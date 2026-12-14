import { BadRequestException } from '@nestjs/common';
import { signEmailPreferencesToken, verifyEmailPreferencesToken, verifyScopedEmailPreferencesToken } from '../../common/mail/email-preferences-token';
import { MailService, SuppressedRecipientError, providerMessageIdOf } from '../../common/mail/mail.service';
import { mailFromProblem } from '../../common/mail/platform-sender';
import { PlatformLifecycleMailService } from '../subscription-lifecycle/platform-lifecycle-mail.service';
import { EmailPreferencesService } from './email-preferences.service';

const USER = '0b6f1d7e-2c1a-4d8e-9f3a-5a6b7c8d9e01';
const env = (key: string) => (key === 'JWT_SECRET' ? 'test-secret-that-is-long-enough-for-hmac-use' : undefined);

/** Email plan slice 7: product-tip choice, one-click unsubscribe, suppression and the SES API transport. */
describe('email preferences', () => {
  describe('unsubscribe token', () => {
    it('round-trips, and refuses a tampered or foreign token', () => {
      const token = signEmailPreferencesToken(USER, env);
      expect(verifyEmailPreferencesToken(token, env)).toBe(USER);
      const other = signEmailPreferencesToken('1b6f1d7e-2c1a-4d8e-9f3a-5a6b7c8d9e01', env);
      expect(verifyEmailPreferencesToken(`${token.split('.')[0]}.${other.split('.')[1]}`, env)).toBeNull();
      expect(verifyEmailPreferencesToken(token, () => 'another-secret-that-is-long-enough-to-use')).toBeNull();
      expect(verifyEmailPreferencesToken('garbage', env)).toBeNull();
      expect(verifyEmailPreferencesToken(`${token}.x`, env)).toBeNull();
    });

    it('keeps a news token apart from a tips token: neither can be turned into the other', () => {
      const tips = signEmailPreferencesToken(USER, env);
      const news = signEmailPreferencesToken(USER, env, 'news');
      expect(tips.split('.')).toHaveLength(2); // exactly the format of every tip already sent
      expect(news.split('.')).toHaveLength(3);
      expect(verifyScopedEmailPreferencesToken(tips, env)).toEqual({ userId: USER, scope: 'tips' });
      expect(verifyScopedEmailPreferencesToken(news, env)).toEqual({ userId: USER, scope: 'news' });
      // A news link is no tips link, so the tips-only reader refuses it.
      expect(verifyEmailPreferencesToken(news, env)).toBeNull();
      // Adding ".news" to a tips token, or dropping it from a news token, breaks the signature.
      expect(verifyScopedEmailPreferencesToken(`${tips}.news`, env)).toBeNull();
      expect(verifyScopedEmailPreferencesToken(news.split('.').slice(0, 2).join('.'), env)).toBeNull();
    });
  });

  describe('unsubscribe token when EMAIL_PREFERENCES_SECRET is set later', () => {
    const JWT = 'test-secret-that-is-long-enough-for-hmac-use';
    const NEW = 'dedicated-preferences-secret-of-32-chars-or-more';
    const before = (key: string) => (key === 'JWT_SECRET' ? JWT : undefined);
    const after = (key: string) => (key === 'JWT_SECRET' ? JWT : key === 'EMAIL_PREFERENCES_SECRET' ? NEW : undefined);

    it('keeps every link already sent working, and signs new ones with the new secret', () => {
      const sentBefore = signEmailPreferencesToken(USER, before);
      expect(verifyEmailPreferencesToken(sentBefore, after)).toBe(USER);
      const sentAfter = signEmailPreferencesToken(USER, after);
      expect(sentAfter).not.toBe(sentBefore);
      expect(verifyEmailPreferencesToken(sentAfter, after)).toBe(USER);
    });

    it('does not accept a link signed with a secret that was never ours', () => {
      const foreign = signEmailPreferencesToken(USER, () => 'a-secret-nobody-here-has-ever-configured-at-all');
      expect(verifyEmailPreferencesToken(foreign, after)).toBeNull();
    });

    it('needs one of the two secrets', () => {
      expect(() => signEmailPreferencesToken(USER, () => undefined)).toThrow(/EMAIL_PREFERENCES_SECRET/);
    });
  });

  describe('EmailPreferencesService', () => {
    function setup(user: { productTipsOptIn: boolean | null; consent?: boolean; news?: boolean }) {
      const row = {
        id: USER,
        email: 'priya@example.com',
        productTipsOptIn: user.productTipsOptIn,
        marketingOptIn: user.news ?? false,
        deletedAt: null,
        consents: user.consent === undefined ? [] : [{ marketingOptIn: user.consent }],
      };
      const prisma = {
        user: {
          findUnique: jest.fn(async () => row),
          update: jest.fn(async ({ data }: { data: { productTipsOptIn?: boolean; marketingOptIn?: boolean } }) => {
            if (data.productTipsOptIn !== undefined) row.productTipsOptIn = data.productTipsOptIn;
            if (data.marketingOptIn !== undefined) row.marketingOptIn = data.marketingOptIn;
            return row;
          }),
        },
      };
      const config = { get: (key: string) => (key === 'PUBLIC_WEB_URL' ? 'https://app.example.com' : env(key)) };
      return { service: new EmailPreferencesService(prisma as never, config as never), prisma, row };
    }

    it('follows the sign-up consent until the person chooses, then their choice', async () => {
      expect((await setup({ productTipsOptIn: null }).service.tipsFor('priya@example.com')).wants).toBe(false);
      expect((await setup({ productTipsOptIn: null, consent: false }).service.tipsFor('priya@example.com')).wants).toBe(false);
      expect((await setup({ productTipsOptIn: false, consent: true }).service.tipsFor('priya@example.com')).wants).toBe(false);
      const on = await setup({ productTipsOptIn: null, consent: true }).service.tipsFor('Priya@Example.com');
      expect(on.wants).toBe(true);
      expect(on.unsubscribePageUrl).toMatch(/^https:\/\/app\.example\.com\/email-preferences\/unsubscribe\?token=/);
      expect(on.oneClickUrl).toMatch(/^https:\/\/app\.example\.com\/api\/v1\/email-preferences\/unsubscribe\?token=/);
    });

    it('shows always-on groups, and switches only the one asked for', async () => {
      const { service } = setup({ productTipsOptIn: true });
      const mine = await service.setMine(USER, { productTips: false });
      expect(mine.groups.map((g) => [g.key, g.enabled, g.canTurnOff])).toEqual([
        ['security', true, false],
        ['account', true, false],
        ['billing', true, false],
        ['tips', false, true],
        ['news', false, true],
      ]);
      const withNews = await service.setMine(USER, { news: true });
      expect(withNews.groups.find((g) => g.key === 'news')?.enabled).toBe(true);
      expect(withNews.groups.find((g) => g.key === 'tips')?.enabled).toBe(false); // left as it was
    });

    it('records where a change to news and offers came from', async () => {
      const { service, prisma } = setup({ productTipsOptIn: true });
      await service.setMine(USER, { news: true });
      expect(prisma.user.update).toHaveBeenLastCalledWith({ where: { id: USER }, data: expect.objectContaining({ marketingOptIn: true, marketingOptInSource: 'settings' }) });
    });

    it('a news link switches off news and offers only, and a tips link tips only', async () => {
      const { service, row } = setup({ productTipsOptIn: true, news: true });
      const news = signEmailPreferencesToken(USER, env, 'news');
      await expect(service.preview(news)).resolves.toEqual({ email: 'pr•••@example.com', scope: 'news', enabled: true });
      await expect(service.unsubscribe(news)).resolves.toMatchObject({ scope: 'news', enabled: false });
      expect(row.marketingOptIn).toBe(false);
      expect(row.productTipsOptIn).toBe(true); // tips untouched
      await expect(service.resubscribe(news)).resolves.toMatchObject({ scope: 'news', enabled: true });
      expect(row.marketingOptIn).toBe(true);
      await service.unsubscribe(signEmailPreferencesToken(USER, env));
      expect(row.productTipsOptIn).toBe(false);
      expect(row.marketingOptIn).toBe(true); // news untouched
    });

    it('builds campaign links that carry the news scope', () => {
      const { service } = setup({ productTipsOptIn: null, news: true });
      const links = service.newsLinksFor(USER);
      const token = new URL(links.oneClickUrl).searchParams.get('token') as string;
      expect(links.oneClickUrl).toMatch(/^https:\/\/app\.example\.com\/api\/v1\/email-preferences\/unsubscribe\?token=/);
      expect(verifyScopedEmailPreferencesToken(token, env)).toEqual({ userId: USER, scope: 'news' });
    });

    it('unsubscribes and resubscribes with the signed link; opening it changes nothing', async () => {
      const { service, prisma } = setup({ productTipsOptIn: true });
      const token = signEmailPreferencesToken(USER, env);
      await expect(service.preview(token)).resolves.toEqual({ email: 'pr•••@example.com', scope: 'tips', enabled: true, productTips: true });
      expect(prisma.user.update).not.toHaveBeenCalled();
      await expect(service.unsubscribe(token)).resolves.toMatchObject({ productTips: false });
      await expect(service.resubscribe(token)).resolves.toMatchObject({ productTips: true });
      await expect(service.unsubscribe('nope')).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('product tips in the lifecycle mailer', () => {
    function setup(wants: boolean) {
      const mail = { isConfigured: () => true, sendPlatformMail: jest.fn(async () => ({ messageId: 'm' })) };
      const notifications = { hasDeliveryLog: jest.fn(async () => false), logDelivery: jest.fn(async () => undefined) };
      const prisma = { lifecycleCampaignEnrollment: { upsert: jest.fn(async () => ({})) } };
      const preferences = {
        tipsFor: jest.fn(async () =>
          wants
            ? { wants: true, unsubscribePageUrl: 'https://app.example.com/email-preferences/unsubscribe?token=t', oneClickUrl: 'https://app.example.com/api/v1/email-preferences/unsubscribe?token=t' }
            : { wants: false },
        ),
      };
      const service = new PlatformLifecycleMailService(mail as never, notifications as never, { get: () => 'https://app.example.com' } as never, prisma as never, preferences as never);
      return { service, mail, prisma };
    }

    it('skips a tip for someone who does not want tips', async () => {
      const { service, mail, prisma } = setup(false);
      await expect(
        service.sendCampaignEmail({ companyId: 'c1', companyName: 'Ramraj', recipient: 'o@example.com', campaignKey: 'trial_day_3' }),
      ).resolves.toEqual({ sent: false, reason: 'Product tips off' });
      expect(mail.sendPlatformMail).not.toHaveBeenCalled();
      expect(prisma.lifecycleCampaignEnrollment.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: expect.objectContaining({ status: 'SKIPPED' }) }));
    });

    it('sends a tip with the signed unsubscribe link and one-click headers', async () => {
      const { service, mail } = setup(true);
      await service.sendCampaignEmail({ companyId: 'c1', companyName: 'Ramraj', recipient: 'o@example.com', campaignKey: 'trial_day_3' });
      const sent = (mail.sendPlatformMail.mock.calls[0] as unknown[])[0] as { html: string; headers: Record<string, string> };
      expect(sent.headers).toEqual({
        'List-Unsubscribe': '<https://app.example.com/api/v1/email-preferences/unsubscribe?token=t>',
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      });
      expect(sent.html).toContain('https://app.example.com/email-preferences/unsubscribe?token=t');
    });

    it('does not ask about tips for billing reminders', async () => {
      const { service, mail } = setup(false);
      await service.sendCampaignEmail({ companyId: 'c1', companyName: 'Ramraj', recipient: 'o@example.com', campaignKey: 'renewal_monthly_3', context: { endsOn: '7 Dec 2026' } });
      expect(mail.sendPlatformMail).toHaveBeenCalledTimes(1);
    });
  });

  describe('suppression and transport', () => {
    function mailService(suppressed: boolean) {
      const prisma = { emailSuppression: { findUnique: jest.fn(async () => (suppressed ? { email: 'x' } : null)) } };
      const config = { get: (key: string) => (key === 'MAIL_TRANSPORT' ? 'json' : undefined) };
      return new MailService(config as never, null, prisma as never);
    }
    const msg = { to: 'Bounced@Example.com', subject: 's', text: 't', html: '<p>h</p>', template: 'account_notice' as const };

    it('sends only security mail to a suppressed address', async () => {
      await expect(mailService(true).sendPlatformMail(msg)).rejects.toBeInstanceOf(SuppressedRecipientError);
      await expect(mailService(true).sendPlatformMail({ ...msg, sensitive: true })).resolves.toMatchObject({ to: msg.to });
      await expect(mailService(false).sendPlatformMail(msg)).resolves.toMatchObject({ to: msg.to });
    });

    it('reads the SES message id from both SMTP and API responses', () => {
      expect(providerMessageIdOf('250 Ok 0109019a1b2c3d4e-5f6a7b8c-0000')).toBe('0109019a1b2c3d4e-5f6a7b8c-0000');
      expect(providerMessageIdOf('0109019a1b2c3d4e-5f6a7b8c-0000')).toBe('0109019a1b2c3d4e-5f6a7b8c-0000');
      expect(providerMessageIdOf('250 2.0.0 OK queued as 12345')).toBeUndefined();
    });

    it('needs MAIL_FROM in production with the SES API transport', () => {
      expect(mailFromProblem({ NODE_ENV: 'production', MAIL_TRANSPORT: 'ses' })).toMatch(/MAIL_FROM is required/);
      expect(mailFromProblem({ NODE_ENV: 'production', MAIL_TRANSPORT: 'ses', MAIL_FROM: 'no-reply@example.com' })).toBeNull();
    });

    it('builds an SES transport from the region', async () => {
      const config = { get: (key: string) => ({ MAIL_TRANSPORT: 'ses', SES_REGION: 'ap-south-1' } as Record<string, string>)[key] };
      const service = new MailService(config as never, null, null);
      expect(service.isConfigured()).toBe(true);
      const transport = await (service as unknown as { getTransporter: () => Promise<{ transporter: { name: string } }> }).getTransporter();
      expect(transport.transporter.name).toBe('SESTransport');
    });
  });
});
