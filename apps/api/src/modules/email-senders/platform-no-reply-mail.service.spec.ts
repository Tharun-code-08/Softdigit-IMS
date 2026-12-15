import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import type { PrismaService } from '../../prisma/prisma.service';
import type { PlatformAuditService } from '../platform/platform-audit.service';
import { decodeNoReplyCursor, encodeNoReplyCursor, PlatformNoReplyMailService } from './platform-no-reply-mail.service';

const admin = { id: 'admin-1', email: 'ops@softdigit.test' } as RequestUser;
const COMPANY = '11111111-1111-4111-8111-111111111111';
const ID = '22222222-2222-4222-8222-222222222222';
const at = new Date('2026-12-01T10:00:00.000Z');

function systemRow(over: Record<string, unknown> = {}) {
  return {
    id: ID,
    kind: 'platform',
    recipient: 'Ravi@Example.com',
    subject: 'Welcome',
    sensitive: false,
    bodyHtml: null as string | null,
    template: 'account_notice' as string | null,
    fromEmail: 'no-reply@softdigitconsulting.com',
    fromName: 'SoftdigitIMS',
    replyTo: 'support@softdigitconsulting.com',
    companyId: null as string | null,
    status: 'DELIVERED',
    attempts: 1,
    lastError: null as string | null,
    failureCode: null as string | null,
    messageId: 'm1',
    providerMessageId: 'p1',
    sentAt: at,
    deliveredAt: new Date(at.getTime() + 5000),
    createdAt: at,
    updatedAt: new Date(at.getTime() + 5000),
    ...over,
  };
}

function outboxRow(over: Record<string, unknown> = {}) {
  return {
    id: ID,
    entityType: 'invoice',
    entityId: '33333333-3333-4333-8333-333333333333',
    documentNumber: 'INV-0042',
    templateId: 'invoice_created',
    companyId: COMPANY,
    shopId: null,
    recipient: 'buyer@customer.test',
    attachmentFilename: 'INV-0042.pdf',
    status: 'SENT',
    trigger: 'MANUAL',
    attempts: 1,
    retryCount: 0,
    lastError: null as string | null,
    nextRetryAt: null,
    payloadJson: { kind: 'invoice', overrides: { subject: 'Invoice INV-0042', text: 'Invoice', html: '<p>Invoice INV-0042 for <b>₹1,200</b></p>' } } as Prisma.JsonValue,
    sentAt: at,
    sentById: null,
    messageId: 'm2',
    providerMessageId: 'p2',
    deliveredAt: null,
    senderMode: 'relay',
    fromEmail: 'no-reply@softdigitconsulting.com',
    fromName: 'Acme Traders via SoftdigitIMS',
    replyTo: 'owner@acme.test',
    cc: ['accounts@customer.test'],
    bcc: [] as string[],
    subject: null as string | null,
    bodyText: null as string | null,
    bodyHtml: null as string | null,
    failureCode: null as string | null,
    processingAt: null,
    idempotencyKey: null,
    createdAt: at,
    updatedAt: at,
    ...over,
  };
}

type Raw = { strings: readonly string[] };

function make(opts: { raw?: (text: string) => unknown[] } = {}) {
  const prisma = {
    systemEmailMessage: { findUnique: jest.fn() },
    documentEmailOutbox: { findFirst: jest.fn() },
    company: { findMany: jest.fn().mockResolvedValue([{ id: COMPANY, companyName: 'Acme Traders' }]) },
    user: { findFirst: jest.fn().mockResolvedValue(null) },
    emailSuppression: { findFirst: jest.fn().mockResolvedValue(null) },
    companyEmailSuppression: { findMany: jest.fn().mockResolvedValue([]) },
    $queryRaw: jest.fn((sql: Raw) => Promise.resolve(opts.raw ? opts.raw(sql.strings.join('?')) : [])),
  };
  const env: Record<string, string> = { WEB_ORIGIN: 'https://app.softdigitconsulting.com' };
  const config = { get: (key: string) => env[key] } as unknown as ConfigService;
  const audit = { logPlatformAction: jest.fn().mockResolvedValue(undefined) };
  const service = new PlatformNoReplyMailService(prisma as unknown as PrismaService, config, audit as unknown as PlatformAuditService);
  return { prisma, audit, service };
}

describe('PlatformNoReplyMailService.detail', () => {
  it('never returns the text of a code, and records that the email was opened (platform trail only)', async () => {
    const { prisma, audit, service } = make();
    prisma.systemEmailMessage.findUnique.mockResolvedValue(systemRow({ sensitive: true, template: 'password_reset_otp', subject: 'Your code is ******' }));
    const mail = await service.detail(admin, 'system', ID);
    expect(mail.body).toBeNull();
    expect(mail.bodyNote.code).toBe('security');
    expect(mail.type).toBe('security');
    expect(mail.to).toBe('Ravi@Example.com');
    expect(audit.logPlatformAction).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'platform_no_reply_mail_view',
        entityType: 'SystemEmailMessage',
        entityId: ID,
        recordCode: 'R***@Example.com',
        tenantCopy: false,
        extra: { source: 'system', template: 'password_reset_otp', bodyShown: false },
      }),
    );
  });

  it('shows no text for a team invitation, even if a body was somehow kept', async () => {
    const { prisma, service } = make();
    prisma.systemEmailMessage.findUnique.mockResolvedValue(systemRow({ kind: 'business', template: 'user_invite', companyId: COMPANY, bodyHtml: '<a href="https://app/invite?token=abc">Join</a>' }));
    const mail = await service.detail(admin, 'system', ID);
    expect(mail.body).toBeNull();
    expect(mail.bodyNote.code).toBe('not-stored');
    expect(mail.type).toBe('business');
    expect(mail.companyName).toBe('Acme Traders');
    expect(JSON.stringify(mail)).not.toContain('token=abc');
  });

  it('shows no text for a row without a template (sent before templates were recorded) or with an unknown one', async () => {
    const { prisma, service } = make();
    prisma.systemEmailMessage.findUnique.mockResolvedValueOnce(systemRow({ template: null, bodyHtml: '<p>Old</p>' }));
    expect((await service.detail(admin, 'system', ID)).bodyNote.code).toBe('not-stored');
    prisma.systemEmailMessage.findUnique.mockResolvedValueOnce(systemRow({ template: 'something_new', bodyHtml: '<p>New</p>' }));
    expect((await service.detail(admin, 'system', ID)).body).toBeNull();
  });

  it('shows a stored notice cleaned: no scripts, no link targets, with sender and Reply-To', async () => {
    const { prisma, service } = make();
    prisma.systemEmailMessage.findUnique.mockResolvedValue(
      systemRow({ bodyHtml: '<p>Hello</p><script>alert(1)</script><a href="https://app.softdigitconsulting.com/email-preferences?token=t1">Manage email</a>' }),
    );
    const mail = await service.detail(admin, 'system', ID);
    expect(mail.bodyNote.code).toBe('shown');
    expect(mail.body?.html).toContain('Hello');
    expect(mail.body?.html).toContain('Manage email');
    expect(mail.body?.html).not.toMatch(/<script|href=|token=t1/);
    expect(mail.body?.imageOrigins).toEqual(['https://app.softdigitconsulting.com']);
    expect(mail.from).toEqual({ email: 'no-reply@softdigitconsulting.com', name: 'SoftdigitIMS' });
    expect(mail.replyTo).toBe('support@softdigitconsulting.com');
    expect(mail.timeline.map((e) => e.event)).toEqual(['created', 'sent', 'delivered']);
  });

  it('says the text was cleared when a stored kind has none left', async () => {
    const { prisma, service } = make();
    prisma.systemEmailMessage.findUnique.mockResolvedValue(systemRow({ kind: 'business', template: 'dunning', bodyHtml: null }));
    const mail = await service.detail(admin, 'system', ID);
    expect(mail.bodyNote).toEqual({ code: 'cleared', text: 'The text is no longer kept: it is cleared 90 days after sending.' });
  });

  it.each(['rfq_invite', 'supplier_portal_link', 'sales_quotation_customer'])('never returns the text of %s, which signs the recipient in', async (templateId) => {
    const { prisma, service } = make();
    prisma.documentEmailOutbox.findFirst.mockResolvedValue(outboxRow({ templateId, bodyHtml: '<a href="https://app/portal?token=secret">Open</a>' }));
    const mail = await service.detail(admin, 'business', ID);
    expect(mail.body).toBeNull();
    expect(mail.bodyNote.code).toBe('sign-in-link');
    expect(JSON.stringify(mail)).not.toContain('secret');
  });

  it('shows a one-click invoice email from its payload, with the document, copies and attachment', async () => {
    const { prisma, audit, service } = make();
    prisma.documentEmailOutbox.findFirst.mockResolvedValue(outboxRow());
    const mail = await service.detail(admin, 'business', ID);
    expect(prisma.documentEmailOutbox.findFirst).toHaveBeenCalledWith({ where: { id: ID, senderMode: 'relay' } });
    expect(mail.body?.html).toContain('Invoice INV-0042');
    expect(mail.subject).toBe('Invoice INV-0042');
    expect(mail.document).toEqual({ type: 'invoice', id: '33333333-3333-4333-8333-333333333333', number: 'INV-0042' });
    expect(mail.attachments).toEqual(['INV-0042.pdf']);
    expect(mail.cc).toEqual(['accounts@customer.test']);
    expect(mail.from).toEqual({ email: 'no-reply@softdigitconsulting.com', name: 'Acme Traders via SoftdigitIMS' });
    expect(audit.logPlatformAction).toHaveBeenCalledWith(expect.objectContaining({ entityType: 'DocumentEmailOutbox', companyId: COMPANY, tenantCopy: false }));
  });

  it('maps a waiting outbox row to Queued and a refused address to Suppressed, with the provider error cleaned', async () => {
    const { prisma, service } = make();
    prisma.documentEmailOutbox.findFirst.mockResolvedValueOnce(outboxRow({ status: 'PENDING_SEND', sentAt: null }));
    expect((await service.detail(admin, 'business', ID)).status).toBe('QUEUED');
    prisma.documentEmailOutbox.findFirst.mockResolvedValueOnce(
      outboxRow({ status: 'FAILED', failureCode: 'SUPPRESSED', sentAt: null, lastError: 'smtp://user:pass@mail.test refused buyer@customer.test', updatedAt: new Date(at.getTime() + 60_000) }),
    );
    const failed = await service.detail(admin, 'business', ID);
    expect(failed.status).toBe('SUPPRESSED');
    expect(failed.failureReason).not.toContain('pass@');
    expect(failed.failureReason).toContain('b***@customer.test');
    expect(failed.timeline.at(-1)).toMatchObject({ event: 'suppressed' });
  });

  it('finds nothing for a workspace email that did not go through the platform address, and refuses an unknown source', async () => {
    const { prisma, audit, service } = make();
    prisma.documentEmailOutbox.findFirst.mockResolvedValue(null);
    await expect(service.detail(admin, 'business', ID)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.detail(admin, 'inbox', ID)).rejects.toBeInstanceOf(BadRequestException);
    expect(audit.logPlatformAction).not.toHaveBeenCalled();
  });
});

describe('PlatformNoReplyMailService.list', () => {
  it('records a search for one exact address once, on the first page only', async () => {
    const { audit, service } = make();
    await service.list(admin, { q: ' Ravi@Example.com ' });
    expect(audit.logPlatformAction).toHaveBeenCalledTimes(1);
    expect(audit.logPlatformAction).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'platform_no_reply_mail_search', entityType: 'MailPerson', recordCode: 'r***@example.com', tenantCopy: false }),
    );
    const cursor = encodeNoReplyCursor({ created_key: '2026-12-01T10:00:00.000000', source: 'system', id: ID });
    await service.list(admin, { q: 'ravi@example.com', cursor });
    await service.list(admin, { q: 'ravi' });
    expect(audit.logPlatformAction).toHaveBeenCalledTimes(1);
  });

  it('refuses a query parameter given more than once, whatever it is', async () => {
    const { service, prisma } = make();
    // Express turns ?type=a&type=b into an array: refused before it reaches a check or the database.
    for (const key of ['type', 'status', 'companyId', 'from', 'to', 'q', 'template', 'cursor', 'limit'] as const) {
      await expect(service.list(admin, { [key]: ['security', 'account'] })).rejects.toThrow(`Give "${key}" once, as text.`);
    }
    await expect(service.list(admin, { q: { $ne: '' } })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.people({ source: ['user', 'billing'] })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.people({ q: ['a', 'b'] })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.person(admin, 'a@user.test', { cursor: ['x', 'y'] })).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('refuses unknown filters and keeps the range inside what the logs keep', async () => {
    const { service } = make();
    await expect(service.list(admin, { status: 'OPENED' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.list(admin, { type: 'marketing' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.list(admin, { companyId: 'acme' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.list(admin, { from: 'yesterday' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.list(admin, { from: '2026-12-10', to: '2026-12-01' })).rejects.toBeInstanceOf(BadRequestException);
    const old = await service.list(admin, { from: '2001-01-01' });
    // The longest log keeps 400 days by default.
    expect(Date.now() - new Date(old.from).getTime()).toBeLessThanOrEqual(400 * 86_400_000 + 5_000);
    expect(old.retentionDays).toBe(400);
    expect(old.bodyDays).toBe(90);
    // Document emails are kept 400 days, the platform's own and other workspace mail 180.
    expect(old.logDays).toEqual({ documents: 400, other: 180 });
  });

  it('returns full addresses, workspace names, the unified status and a cursor when there is more', async () => {
    const rows = [0, 1].map((i) => ({
      source: 'business',
      id: `4444444${i}-4444-4444-8444-444444444444`,
      created_at: at,
      created_key: '2026-12-01T10:00:00.123456',
      mail_type: 'business',
      template: 'invoice_created',
      recipient: 'Buyer@Customer.test',
      subject: 'Invoice',
      company_id: COMPANY,
      status: 'QUEUED',
      failure_code: null,
      sent_at: null,
      delivered_at: null,
      document_number: 'INV-1',
      entity_type: 'invoice',
    }));
    const { service } = make({ raw: (text) => (text.includes('GROUP BY x.status') ? [{ status: 'QUEUED', n: 2 }] : rows) });
    const page = await service.list(admin, { limit: '1' });
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({ recipient: 'Buyer@Customer.test', companyName: 'Acme Traders', status: 'QUEUED', documentNumber: 'INV-1' });
    expect(page.byStatus).toMatchObject({ QUEUED: 2, SENT: 0, SUPPRESSED: 0 });
    expect(decodeNoReplyCursor(page.nextCursor as string)).toEqual({ t: '2026-12-01T10:00:00.123456', s: 'business', i: rows[0].id });
  });
});

describe('no-reply cursor', () => {
  it('round-trips and refuses anything altered', () => {
    const cursor = encodeNoReplyCursor({ created_key: '2026-12-01T10:00:00.000001', source: 'system', id: ID });
    expect(decodeNoReplyCursor(cursor)).toEqual({ t: '2026-12-01T10:00:00.000001', s: 'system', i: ID });
    const forged = Buffer.from(JSON.stringify({ t: "2026-12-01'; DROP TABLE users; --", s: 'system', i: ID })).toString('base64url');
    expect(() => decodeNoReplyCursor(forged)).toThrow(BadRequestException);
    expect(() => decodeNoReplyCursor('not-a-cursor')).toThrow(BadRequestException);
    expect(() => decodeNoReplyCursor(Buffer.from(JSON.stringify({ t: '2026-12-01T10:00:00.000001', s: 'inbox', i: ID })).toString('base64url'))).toThrow(BadRequestException);
  });
});

describe('PlatformNoReplyMailService.people', () => {
  const page = [
    { key: 'a@user.test', email: 'A@User.test', name: 'Asha', sources: ['user', 'recipient'], company_ids: [COMPANY] },
    { key: 'b@customer.test', email: 'b@customer.test', name: 'Bright Retail', sources: ['customer', 'recipient'], company_ids: [COMPANY] },
    { key: 'c@lead.test', email: 'c@lead.test', name: null, sources: ['recipient'], company_ids: [] },
    { key: 'd@blocked.test', email: 'd@blocked.test', name: null, sources: ['suppressed'], company_ids: [COMPANY] },
  ];
  const raw = (text: string): unknown[] => {
    if (text.includes('page AS')) return page;
    if (text.includes('FROM users u WHERE u.deleted_at IS NULL AND lower(u.email) IN')) return [{ key: 'a@user.test', tips: true, news: false, active: true }];
    if (text.includes('FROM email_suppressions WHERE')) return [{ key: 'd@blocked.test', reason: 'COMPLAINT' }];
    if (text.includes('FROM company_email_suppressions WHERE')) return [{ key: 'd@blocked.test', n: 1 }];
    if (text.includes('last30')) return [{ key: 'a@user.test', last_at: at, last30: 3 }];
    return [];
  };

  it('labels each address by where it comes from, with choices only for user accounts and blocks per address', async () => {
    const { service } = make({ raw });
    const result = await service.people({});
    const byEmail = Object.fromEntries(result.items.map((p) => [p.email, p]));
    expect(byEmail['A@User.test']).toMatchObject({ sources: ['user'], tips: true, news: false, last30Days: 3, lastEmailAt: at, workspaces: [{ id: COMPANY, name: 'Acme Traders' }] });
    expect(byEmail['b@customer.test']).toMatchObject({ sources: ['customer'], tips: null, news: null, last30Days: 0, lastEmailAt: null });
    expect(byEmail['c@lead.test']).toMatchObject({ sources: ['recipient'], workspaceCount: 0 });
    expect(byEmail['d@blocked.test']).toMatchObject({ sources: ['suppressed'], suppressed: { global: 'COMPLAINT', workspaces: 1 } });
    expect(result.nextCursor).toBeNull();
  });

  it('refuses an unknown source or workspace id', async () => {
    const { service } = make({ raw });
    await expect(service.people({ source: 'everyone' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.people({ companyId: 'x' })).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('PlatformNoReplyMailService.person', () => {
  it('records that a person was opened, and refuses what is not an address', async () => {
    const { audit, service } = make({ raw: (text) => (text.includes('WHERE e.key =') ? [{ key: 'a@user.test', email: 'A@User.test', name: 'Asha', source: 'user', company_id: COMPANY }] : []) });
    const person = await service.person(admin, 'A@User.test');
    expect(person.email).toBe('A@User.test');
    expect(person.sources).toEqual(['user']);
    expect(audit.logPlatformAction).toHaveBeenCalledWith(expect.objectContaining({ action: 'platform_mail_person_view', recordCode: 'a***@user.test', tenantCopy: false }));
    await expect(service.person(admin, 'not an address')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('is not found when the address is unknown and received nothing', async () => {
    const { audit, service } = make();
    await expect(service.person(admin, 'nobody@nowhere.test')).rejects.toBeInstanceOf(NotFoundException);
    expect(audit.logPlatformAction).not.toHaveBeenCalled();
  });
});
