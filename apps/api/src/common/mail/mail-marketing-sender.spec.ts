import { MailRefusedError, SuppressedRecipientError } from './mail-failure';
import { MailService } from './mail.service';
import { renderCampaignEmail } from './platform/marketing-campaign.template';

/**
 * Mail plan 3.1: campaign email has its own sender and its own configuration set, and is refused rather
 * than sent through the transactional ones (the sign-in codes depend on their reputation).
 */
const CAMPAIGN = '11111111-2222-4333-8444-555555555555';
const RECIPIENT = '99999999-aaaa-4bbb-8ccc-dddddddddddd';
const HEADERS = { 'List-Unsubscribe': '<https://app.example.com/api/v1/email-preferences/unsubscribe?token=t>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' };
const MAIL = { to: 'priya@example.com', subject: 'News', text: 'Hello', html: '<p>Hello</p>', headers: HEADERS, campaignId: CAMPAIGN, recipientId: RECIPIENT };

function setup(env: Record<string, string> = {}, suppressed = false) {
  const values: Record<string, string> = {
    MAIL_TRANSPORT: 'json',
    MAIL_FROM: 'no-reply@softdigitconsulting.com',
    SES_CONFIGURATION_SET: 'softdigit-events',
    MAIL_BCC: 'copies@softdigitconsulting.com',
    ...env,
  };
  const config = { get: (key: string) => values[key] };
  const prisma = { emailSuppression: { findUnique: jest.fn(async () => (suppressed ? { email: 'x' } : null)) } };
  const service = new MailService(config as never, null, prisma as never);
  const sendMail = jest.fn(async () => ({ messageId: '<m@x>', response: '250 Ok 0109019a1b2c3d4e-5f6a7b8c-0000', rejected: [] }));
  (service as unknown as { getTransporter: () => Promise<unknown> }).getTransporter = async () => ({ sendMail });
  return { service, sendMail, prisma };
}
const CONFIGURED = { MARKETING_FROM: 'news@news.softdigitconsulting.com', MARKETING_SES_CONFIGURATION_SET: 'softdigit-marketing' };

describe('campaign delivery', () => {
  it('is refused until both the sender and the configuration set are set, and sends nothing', async () => {
    const partial: Array<Record<string, string>> = [{}, { MARKETING_FROM: CONFIGURED.MARKETING_FROM }, { MARKETING_SES_CONFIGURATION_SET: CONFIGURED.MARKETING_SES_CONFIGURATION_SET }];
    for (const env of partial) {
      const { service, sendMail } = setup(env);
      await expect(service.deliverMarketingMail(MAIL)).rejects.toBeInstanceOf(MailRefusedError);
      expect(sendMail).not.toHaveBeenCalled();
    }
    expect(setup({}).service.marketingSettings()).toBeNull();
    expect(setup(CONFIGURED).service.marketingSettings()).toEqual({ from: CONFIGURED.MARKETING_FROM, configurationSet: 'softdigit-marketing' });
  });

  it('refuses a sender that is not an address', async () => {
    const { service, sendMail } = setup({ ...CONFIGURED, MARKETING_FROM: 'not an address' });
    await expect(service.deliverMarketingMail(MAIL)).rejects.toBeInstanceOf(MailRefusedError);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('sends from the marketing address through the marketing set, never the transactional one or its copy', async () => {
    const { service, sendMail } = setup(CONFIGURED);
    const result = await service.deliverMarketingMail(MAIL);
    expect(result.providerMessageId).toBe('0109019a1b2c3d4e-5f6a7b8c-0000');
    const sent = (sendMail.mock.calls[0] as unknown[])[0] as { from: string; replyTo: string; bcc?: string; headers: Record<string, string> };
    expect(sent.from).toBe('"SoftdigitIMS" <news@news.softdigitconsulting.com>');
    expect(sent.replyTo).toBe('office@softdigitconsulting.com');
    expect(sent.bcc).toBeUndefined(); // MAIL_BCC is set, and a campaign never carries it
    expect(sent.headers['X-SES-CONFIGURATION-SET']).toBe('softdigit-marketing');
    expect(sent.headers['X-SES-MESSAGE-TAGS']).toBe(`kind=marketing, campaign=${CAMPAIGN}, recipient=${RECIPIENT}`);
    expect(sent.headers['List-Unsubscribe']).toBe(HEADERS['List-Unsubscribe']);
    expect(sent.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
  });

  it('refuses an address on the suppression list, and sends nothing', async () => {
    const { service, sendMail } = setup(CONFIGURED, true);
    await expect(service.deliverMarketingMail(MAIL)).rejects.toBeInstanceOf(SuppressedRecipientError);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('never falls back to the transactional configuration set, even when called with the marketing tag directly', async () => {
    const { service, sendMail } = setup({ MARKETING_FROM: CONFIGURED.MARKETING_FROM });
    await expect(service.sendMail({ ...MAIL, tags: { kind: 'marketing' } })).rejects.toBeInstanceOf(MailRefusedError);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('leaves every other mail kind on its own configuration set', async () => {
    const { service, sendMail } = setup({ ...CONFIGURED, SES_BUSINESS_CONFIGURATION_SET: 'softdigit-business' });
    await service.sendMail({ ...MAIL, tags: { kind: 'platform' } });
    await service.sendMail({ ...MAIL, tags: { kind: 'business', company: CAMPAIGN } });
    const sets = sendMail.mock.calls.map((c) => ((c as unknown[])[0] as { headers: Record<string, string> }).headers['X-SES-CONFIGURATION-SET']);
    expect(sets).toEqual(['softdigit-events', 'softdigit-business']);
  });
});

describe('the campaign email', () => {
  const content = { heading: 'Big <b>news</b>', paragraphs: ['Hello & welcome', 'Second <script>x</script>'], button: { label: 'See it', url: 'https://example.com/x?a=1&b=2' }, closing: 'The team' };
  const render = (over: Partial<Parameters<typeof renderCampaignEmail>[0]> = {}) =>
    renderCampaignEmail({ subject: 'News', preheader: 'A preview', content, unsubscribeUrl: 'https://app.example.com/email-preferences/unsubscribe?token=t', postalAddress: '12 MG Road, Chennai 600001', ...over });

  it('escapes everything an admin types, so a campaign cannot add markup', () => {
    const { html } = render();
    expect(html).not.toContain('<b>news</b>');
    expect(html).not.toContain('<script>');
    expect(html).toContain('Big &lt;b&gt;news&lt;/b&gt;');
    expect(html).toContain('Hello &amp; welcome');
  });

  it('carries the unsubscribe link and the postal address in both parts, and says why the person gets it', () => {
    const { html, text } = render();
    for (const part of [html, text]) {
      expect(part).toContain('https://app.example.com/email-preferences/unsubscribe?token=t');
      expect(part).toContain('12 MG Road, Chennai 600001');
      expect(part).toContain('because you asked for them');
    }
  });

  it('puts only a secure link behind the button', () => {
    expect(render().html).toContain('href="https://example.com/x?a=1&amp;b=2"');
    for (const url of ['http://example.com', 'javascript:alert(1)', 'mailto:a@b.co']) {
      const { html, text } = render({ content: { ...content, button: { label: 'Go', url } } });
      expect(html).not.toContain(url);
      expect(text).not.toContain(url);
    }
  });
});
