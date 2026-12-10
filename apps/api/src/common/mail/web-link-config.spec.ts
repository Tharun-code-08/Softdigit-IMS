import { envValidationSchema } from '../../config/env.validation';
import { PlatformLifecycleMailService } from '../../modules/subscription-lifecycle/platform-lifecycle-mail.service';
import {
  buildPasswordResetUrl,
  buildQuotationPortalReviewUrl,
  buildSupplierPortalSubmitUrl,
  buildUserInviteAcceptUrl,
  resolvePublicWebOrigin,
} from './portal-url';
import { configuredWebOrigin, DEV_WEB_ORIGIN, webLinkProblem } from './web-link-config';

const lookup = (env: Record<string, string | undefined>) => (name: string) => env[name];
const config = (env: Record<string, string | undefined>) => ({ get: (name: string) => env[name] }) as never;

// What production's .env held until 2026-12-05: the staging example's address, still in WEB_ORIGIN as well.
const STALE = 'http://erp-softdigit.tech';
const APP = 'https://app.softdigitconsulting.com';

describe('where links in emails go (configuredWebOrigin)', () => {
  it('uses PUBLIC_WEB_URL first, without a trailing slash', () => {
    expect(configuredWebOrigin(lookup({ PUBLIC_WEB_URL: `${APP}/`, WEB_ORIGIN: 'https://other.example.com' }))).toBe(APP);
    expect(configuredWebOrigin(lookup({ PUBLIC_WEB_URL: ` ${APP}// ` }))).toBe(APP);
  });

  it('then the older names that plan and receipt mails used to read alone', () => {
    expect(configuredWebOrigin(lookup({ WEB_APP_URL: 'https://a.example.com', APP_URL: 'https://b.example.com', WEB_ORIGIN: 'https://c.example.com' }))).toBe('https://a.example.com');
    expect(configuredWebOrigin(lookup({ APP_URL: 'https://b.example.com', WEB_ORIGIN: 'https://c.example.com' }))).toBe('https://b.example.com');
  });

  it('then the first WEB_ORIGIN entry', () => {
    expect(configuredWebOrigin(lookup({ WEB_ORIGIN: `${APP}, https://www.softdigitconsulting.com` }))).toBe(APP);
  });

  it('is null when nothing is set, and skips blank values', () => {
    expect(configuredWebOrigin(lookup({}))).toBeNull();
    expect(configuredWebOrigin(lookup({ PUBLIC_WEB_URL: '  ', WEB_APP_URL: '', WEB_ORIGIN: ' ,https://x.example.com' }))).toBeNull();
  });
});

describe('resolvePublicWebOrigin and the link builders', () => {
  it('builds every kind of link on the one configured address', () => {
    const cfg = config({ PUBLIC_WEB_URL: APP });
    expect(resolvePublicWebOrigin(cfg)).toBe(APP);
    expect(buildUserInviteAcceptUrl(cfg, 'a b')).toBe(`${APP}/invite/accept?token=a%20b`);
    expect(buildPasswordResetUrl(cfg, 't')).toBe(`${APP}/reset-password?token=t`);
    expect(buildSupplierPortalSubmitUrl(cfg, 't')).toBe(`${APP}/supplier-portal/submit?token=t`);
    expect(buildQuotationPortalReviewUrl(cfg, 't')).toBe(`${APP}/quotation-portal/review?token=t`);
  });

  it('falls back to the development address only when nothing is configured', () => {
    expect(resolvePublicWebOrigin(config({}))).toBe(DEV_WEB_ORIGIN);
    expect(resolvePublicWebOrigin(config({ WEB_ORIGIN: APP }))).toBe(APP);
  });

  it('shows the 2026-12-05 incident: PUBLIC_WEB_URL decides, even over a correct WEB_ORIGIN', () => {
    const cfg = config({ PUBLIC_WEB_URL: STALE, WEB_ORIGIN: `${APP},https://www.softdigitconsulting.com` });
    expect(buildUserInviteAcceptUrl(cfg, 't')).toBe(`${STALE}/invite/accept?token=t`);
  });
});

describe('plan, trial and receipt mails use the same address', () => {
  // They used to read WEB_APP_URL / APP_URL only, so production (which sets neither) linked them to localhost.
  function serviceWith(env: Record<string, string | undefined>) {
    const prisma = { idempotencyKey: { create: jest.fn(async () => ({})), deleteMany: jest.fn(async () => ({ count: 1 })) }, lifecycleCampaignEnrollment: { upsert: jest.fn(async () => ({})) } };
    const mail = { isConfigured: () => true, sendPlatformMail: jest.fn(async () => ({ messageId: 'm' })) };
    const notifications = { logDelivery: jest.fn(async () => undefined), hasDeliveryLog: jest.fn(async () => false) };
    const service = new PlatformLifecycleMailService(mail as never, notifications as never, config(env), prisma as never);
    return { service, mail };
  }

  it('links the receipt to PUBLIC_WEB_URL, not to localhost', async () => {
    const { service, mail } = serviceWith({ PUBLIC_WEB_URL: APP });
    await service.sendPaymentReceipt({
      companyId: 'c1',
      recipient: 'owner@example.com',
      paymentId: 'pay-1',
      receipt: { variant: 'renewed', companyName: 'Asha Traders', planName: 'Pro', billingCycle: 'Monthly', amountDisplay: '₹1,499.00', invoiceNumber: 'SDC-1' },
    });
    const sent = (mail.sendPlatformMail.mock.calls[0] as unknown[])[0] as { html: string; text: string };
    expect(sent.html).toContain(`${APP}/upgrade`);
    expect(sent.html).not.toContain('localhost');
    expect(sent.text).not.toContain('localhost');
  });

  it('links a plan campaign mail (login, upgrade, unsubscribe) to PUBLIC_WEB_URL', async () => {
    const { service, mail } = serviceWith({ PUBLIC_WEB_URL: APP });
    const result = await service.sendCampaignEmail({
      companyId: 'c1',
      companyName: 'Asha Traders',
      recipient: 'owner@example.com',
      campaignKey: 'trial_expired_day_0',
    });
    expect(result.sent).toBe(true);
    const sent = (mail.sendPlatformMail.mock.calls[0] as unknown[])[0] as { html: string; text: string };
    expect(sent.html).toContain(`${APP}/upgrade`);
    expect(sent.html).not.toContain('localhost');
    expect(sent.text).not.toContain('localhost');
  });
});

describe('production refuses to start with an unusable link address (webLinkProblem)', () => {
  const production = { NODE_ENV: 'production' };

  it('needs an address', () => {
    expect(webLinkProblem(production)).toMatch(/No web address is set/);
    expect(webLinkProblem({ ...production, PUBLIC_WEB_URL: '  ' })).toMatch(/No web address is set/);
  });

  it.each(['http://localhost:5173', 'http://127.0.0.1:5200', 'https://localhost', 'http://0.0.0.0:3000', 'http://[::1]:5173'])('refuses %s, which only works on the server itself', (url) => {
    expect(webLinkProblem({ ...production, PUBLIC_WEB_URL: url })).toMatch(/point at/);
  });

  it('refuses plain http, because invitation and password-reset links carry a one-time credential', () => {
    expect(webLinkProblem({ ...production, PUBLIC_WEB_URL: STALE })).toMatch(/plain http \(http:\/\/erp-softdigit\.tech\)/);
  });

  it('refuses an address that is not one', () => {
    expect(webLinkProblem({ ...production, PUBLIC_WEB_URL: 'app.softdigitconsulting.com' })).toMatch(/not a valid address/);
  });

  it('accepts an https address, from PUBLIC_WEB_URL or the first WEB_ORIGIN entry', () => {
    expect(webLinkProblem({ ...production, PUBLIC_WEB_URL: APP })).toBeNull();
    expect(webLinkProblem({ ...production, WEB_ORIGIN: `${APP},http://localhost:5173` })).toBeNull();
  });

  it('judges the address the links would really use: a localhost first WEB_ORIGIN entry is refused', () => {
    expect(webLinkProblem({ ...production, WEB_ORIGIN: `http://localhost:5173,${APP}` })).toMatch(/point at localhost/);
  });

  it('leaves development, test and staging-like names alone', () => {
    for (const NODE_ENV of ['development', 'test', 'staging', undefined]) {
      expect(webLinkProblem({ NODE_ENV, PUBLIC_WEB_URL: STALE })).toBeNull();
      expect(webLinkProblem({ NODE_ENV })).toBeNull();
    }
  });

  it('stops the app from starting in production, with a message that says what to set', () => {
    const base = {
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres://x',
      JWT_SECRET: 'jwt-Qx7vR2mL9pT4wZ8kN3bF6hJ1cY5dS0aE',
      REFRESH_SECRET: 'refresh-Lm4Tq8Wz2Xc6Vb0Nn9Kj3Hg7Fd5Sa1Pe',
      MAIL_TRANSPORT: 'ses',
      MAIL_FROM: 'no-reply@example.com',
      BACKUP_FEATURE_ENABLED: 'false',
    };
    const validate = (extra: Record<string, string>) => envValidationSchema.validate({ ...base, ...extra }, { allowUnknown: true });
    expect(validate({ PUBLIC_WEB_URL: STALE }).error?.message).toMatch(/plain http.*Set PUBLIC_WEB_URL to the https address/s);
    expect(validate({}).error?.message).toMatch(/No web address is set/);
    expect(validate({ PUBLIC_WEB_URL: APP }).error).toBeUndefined();
    expect(envValidationSchema.validate({ ...base, NODE_ENV: 'development' }, { allowUnknown: true }).error).toBeUndefined();
  });
});
