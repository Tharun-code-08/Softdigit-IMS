import { EMAIL_TEMPLATE_IDS } from '../../modules/email-notifications/email-notifications.constants';
import { ConfigService } from '@nestjs/config';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';
import { MailService } from './mail.service';
import { sendContextOf } from './mail-failure';
import { MAIL_TEMPLATES, mailPolicy } from './mail-policy';
import { trackedByOutbox } from './outbox-scope';
import type { ResolvedRelaySender } from '../../modules/email-senders/email-sender.constants';

/**
 * The Control Center's "No-reply mail" shows every email on the platform address. A relay send is
 * written to the system email log unless an outbox row records it, so a new caller is visible by
 * default and nothing is logged twice.
 */
const relay: ResolvedRelaySender = { mode: 'platform_relay', companyId: 'co-1', fromName: 'Ramraj Cotton', replyTo: 'shop@ramraj.test', dailyCap: 25 };

function setup() {
  const created: Array<Record<string, any>> = [];
  const prisma = {
    systemEmailMessage: { create: jest.fn(async ({ data }: { data: Record<string, any> }) => { created.push(data); return data; }) },
    emailSuppression: { findUnique: jest.fn(async () => null as null | { email: string; reason: string }) },
  };
  const senders = { reserveRelay: jest.fn(async () => undefined), releaseRelay: jest.fn(async () => undefined) };
  const config = { get: (key: string) => (key === 'MAIL_TRANSPORT' ? 'json' : undefined) } as unknown as ConfigService;
  return { service: new MailService(config, senders as never, prisma as never), prisma, senders, created };
}

const mail = { to: 'Buyer@Acme.test', subject: 'Ravi invited you', text: 'Accept', html: '<a href="https://app.test/accept?token=secret">Accept</a>' };

describe('relay mail in the system email log', () => {
  it('writes one row, with the sender and no text for an invitation', async () => {
    const { service, created } = setup();
    await service.sendWithSender(relay, { ...mail, template: 'user_invite' });
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      kind: 'business', template: 'user_invite', companyId: 'co-1', recipient: 'buyer@acme.test', status: 'SENT',
      sensitive: true, bodyHtml: null, fromName: 'Ramraj Cotton via SoftdigitIMS', replyTo: 'shop@ramraj.test',
    });
    expect(created[0].fromEmail).toContain('@');
    expect(JSON.stringify(created[0])).not.toContain('token=secret');
  });

  it('keeps the text of a payment reminder, and none for a template nobody listed', async () => {
    const { service, created } = setup();
    await service.sendWithSender(relay, { ...mail, template: 'dunning_reminder' });
    await service.sendWithSender(relay, mail);
    expect(created[0]).toMatchObject({ template: 'dunning_reminder', sensitive: false, bodyHtml: mail.html });
    expect(created[1]).toMatchObject({ template: null, sensitive: true, bodyHtml: null });
  });

  it('writes nothing when an outbox row records the send', async () => {
    const { service, created } = setup();
    await trackedByOutbox(() => service.sendWithSender(relay, { ...mail, template: 'dunning_reminder' }));
    expect(created).toHaveLength(0);
  });

  it('logs a failed send and carries how it was going out', async () => {
    const { service, senders, created } = setup();
    jest.spyOn(service as never, 'sendMail' as never).mockRejectedValue(new Error('connect ECONNRESET') as never);
    const error = await service.sendWithSender(relay, mail).catch((err: unknown) => err);
    expect(sendContextOf(error)).toMatchObject({ sentVia: 'relay', fromName: 'Ramraj Cotton via SoftdigitIMS' });
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ status: 'FAILED', failureCode: 'TRANSIENT', sentAt: null });
    expect(senders.releaseRelay).toHaveBeenCalled();
  });

  it('logs a bounced address as suppressed, without counting it against the day', async () => {
    const { service, prisma, senders, created } = setup();
    prisma.emailSuppression.findUnique.mockResolvedValue({ email: 'buyer@acme.test', reason: 'BOUNCE' });
    await expect(service.sendWithSender(relay, mail)).rejects.toThrow(/no longer receives/);
    expect(created[0]).toMatchObject({ status: 'SUPPRESSED' });
    expect(senders.reserveRelay).not.toHaveBeenCalled();
  });
});

const src = join(__dirname, '..', '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return name.endsWith('.ts') && !name.endsWith('.spec.ts') && !name.endsWith('.testing.ts') ? [path] : [];
  });
}

const files = sourceFiles(src).map((file) => ({ file: relative(src, file).replace(/\\/g, '/'), text: readFileSync(file, 'utf8') }));
const using = (pattern: RegExp) => files.filter(({ text }) => pattern.test(text)).map(({ file }) => file).sort();

describe('no mail leaves the platform address unseen', () => {
  it('only the outbox senders switch the system log off', () => {
    expect(using(/trackedByOutbox\(/)).toEqual([
      'modules/business-mail/business-mail.service.ts',
      'modules/document-email/document-email.service.ts',
    ]);
  });

  it('nothing sends around the logged paths', () => {
    // sendMail is the raw send. The inbound forward copy goes from the workspace's own address, not no-reply.
    expect(using(/mail\w*\??\.sendMail\(/i)).toEqual(['modules/mail-inbox/mail-inbound.service.ts']);
  });

  it('every template id written in the code has a policy', () => {
    const used = new Set(files.flatMap(({ text }) => [...text.matchAll(/templateId: '([a-z_]+)'/g)].map((m) => m[1])));
    const unknown = [...used].filter((id) => !id.startsWith('platform_') && !(id in MAIL_TEMPLATES));
    expect(unknown).toEqual([]);
  });

  it('never keeps the text of a code, a link or an invitation', () => {
    expect(mailPolicy('user_invite').body).toBe('never');
    expect(mailPolicy('rfq_invite').body).toBe('hidden');
    expect(mailPolicy('supplier_portal_link').body).toBe('hidden');
    expect(mailPolicy('internal_alert_low_stock').body).toBe('keep');
    expect(mailPolicy('something_new').body).toBe('never');
  });
});

describe('the workspace email templates', () => {
  it('each have a policy, however their id is chosen at run time', () => {
    expect(EMAIL_TEMPLATE_IDS.filter((id) => mailPolicy(id).type === 'other')).toEqual([]);
  });
});
