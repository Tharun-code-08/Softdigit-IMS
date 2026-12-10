import { BadRequestException, NotFoundException } from '@nestjs/common';
import { DocumentEmailStatus, DocumentEmailTrigger } from '@prisma/client';
import { FakeOutbox } from '../business-mail/fake-outbox.testing';
import { decodeCursor, EmailActivityService, encodeCursor, statusWhere } from './email-activity.service';

const COMPANY = '11111111-1111-4111-8111-111111111111';
const OTHER = '99999999-9999-4999-8999-999999999999';
const user = { id: 'u-1', companyId: COMPANY } as never;

function setup() {
  const outbox = new FakeOutbox();
  const suppressions: Array<{ id: string; companyId: string; email: string; reason: string; detail: string | null; createdAt: Date }> = [
    { id: 's-1', companyId: COMPANY, email: 'bounced@x.test', reason: 'BOUNCE', detail: null, createdAt: new Date() },
    { id: 's-2', companyId: OTHER, email: 'theirs@x.test', reason: 'BOUNCE', detail: null, createdAt: new Date() },
  ];
  const prisma = {
    documentEmailOutbox: outbox,
    companyEmailSuppression: {
      count: jest.fn(async ({ where }: any) => suppressions.filter((s) => s.companyId === where.companyId).length),
      findMany: jest.fn(async ({ where }: any) => suppressions.filter((s) => s.companyId === where.companyId)),
      deleteMany: jest.fn(async ({ where }: any) => {
        const before = suppressions.length;
        const keep = suppressions.filter((s) => !(s.id === where.id && s.companyId === where.companyId));
        suppressions.splice(0, suppressions.length, ...keep);
        return { count: before - keep.length };
      }),
    },
  };
  const documentEmail = { processOutbox: jest.fn() };
  const businessMail = { scheduleRetry: jest.fn().mockResolvedValue(undefined) };
  const service = new EmailActivityService(prisma as never, documentEmail as never, businessMail as never);
  let n = 0;
  const add = async (over: Record<string, unknown> = {}) =>
    outbox.create({
      data: {
        entityType: 'invoice', entityId: null, documentNumber: `INV-${(n += 1)}`, templateId: 'invoice_created', companyId: COMPANY, recipient: 'buyer@acme.test',
        status: DocumentEmailStatus.SENT, trigger: DocumentEmailTrigger.MANUAL, payloadJson: { kind: 'invoice', overrides: { subject: 'Invoice', text: 'T', html: '<p>H</p>' } },
        createdAt: new Date(Date.UTC(2026, 11, 1, 0, n)), ...over,
      },
    });
  return { service, outbox, prisma, documentEmail, businessMail, add };
}

describe('EmailActivityService: the list', () => {
  it('lists the newest first and pages without repeating or skipping a row', async () => {
    const { service, add } = setup();
    for (let i = 0; i < 5; i += 1) await add();
    const first = await service.list(user, { take: 2 });
    expect(first.items.map((r) => r.documentNumber)).toEqual(['INV-5', 'INV-4']);
    const second = await service.list(user, { take: 2, cursor: first.nextCursor! });
    expect(second.items.map((r) => r.documentNumber)).toEqual(['INV-3', 'INV-2']);
    const last = await service.list(user, { take: 2, cursor: second.nextCursor! });
    expect(last.items.map((r) => r.documentNumber)).toEqual(['INV-1']);
    expect(last.nextCursor).toBeNull();
  });

  it("never shows another workspace's mail", async () => {
    const { service, add } = setup();
    await add();
    await add({ companyId: OTHER, documentNumber: 'THEIRS' });
    const result = await service.list(user, {});
    expect(result.items.map((r) => r.documentNumber)).toEqual(['INV-1']);
  });

  it('tells a refused address from other failures, and counts what needs attention', async () => {
    const { service, add } = setup();
    await add({ status: DocumentEmailStatus.FAILED, failureCode: 'SUPPRESSED', documentNumber: 'REFUSED' });
    await add({ status: DocumentEmailStatus.FAILED, failureCode: 'NO_SENDER', documentNumber: 'NOSENDER' });
    await add({ status: DocumentEmailStatus.FAILED, failureCode: null, documentNumber: 'UNKNOWN' });
    await add({ status: DocumentEmailStatus.PENDING_SEND, documentNumber: 'WAITING' });
    expect((await service.list(user, { status: 'suppressed' })).items.map((r) => r.documentNumber)).toEqual(['REFUSED']);
    expect((await service.list(user, { status: 'failed' })).items.map((r) => r.documentNumber).sort()).toEqual(['NOSENDER', 'UNKNOWN']);
    expect((await service.list(user, { status: 'queued' })).items.map((r) => r.documentNumber)).toEqual(['WAITING']);
    expect((await service.list(user, {})).counts).toEqual({ failed: 2, queued: 1, blocked: 1 });
  });

  it('filters by kind, trigger and dates, and searches recipient, number and subject', async () => {
    const { service, add } = setup();
    await add({ entityType: 'purchase-order', documentNumber: 'PO-7', recipient: 'sup@x.test', trigger: DocumentEmailTrigger.AUTO, subject: 'Order for you' });
    await add({ entityType: 'invoice', documentNumber: 'INV-9', recipient: 'Buyer@Acme.test', createdAt: new Date(Date.UTC(2026, 10, 1)) });
    expect((await service.list(user, { type: 'purchase-order' })).items.map((r) => r.documentNumber)).toEqual(['PO-7']);
    expect((await service.list(user, { trigger: 'AUTO' })).items.map((r) => r.documentNumber)).toEqual(['PO-7']);
    expect((await service.list(user, { q: 'BUYER@acme' })).items.map((r) => r.documentNumber)).toEqual(['INV-9']);
    expect((await service.list(user, { q: 'order for' })).items.map((r) => r.documentNumber)).toEqual(['PO-7']);
    expect((await service.list(user, { q: 'po-7' })).items).toHaveLength(1);
    expect((await service.list(user, { to: '2026-11-30' })).items.map((r) => r.documentNumber)).toEqual(['INV-9']);
    expect((await service.list(user, {})).types).toEqual(['invoice', 'purchase-order']);
  });

  it('turns a cursor into a position and back, and refuses a made-up one', () => {
    const row = { createdAt: new Date('2026-12-01T00:01:00.000Z'), id: 'abc' };
    expect(decodeCursor(encodeCursor(row))).toEqual(row);
    expect(() => decodeCursor('bm90LWEtY3Vyc29y')).toThrow(BadRequestException);
  });

  it('knows every status filter', () => {
    for (const s of ['queued', 'sent', 'delivered', 'failed', 'bounced', 'suppressed'] as const) expect(statusWhere(s)).toBeDefined();
  });
});

describe('EmailActivityService: one email', () => {
  it('shows the subject and content kept in the document mail, and when it can be tried again', async () => {
    const { service, add } = setup();
    const row = await add({ status: DocumentEmailStatus.FAILED, failureCode: 'NO_SENDER', lastError: 'No sender' });
    const detail = await service.detail(user, row.id);
    expect(detail).toMatchObject({ subject: 'Invoice', html: '<p>H</p>', text: 'T', contentCleared: false, canRetry: true, failureCode: 'NO_SENDER' });
    expect(detail).not.toHaveProperty('payloadJson');
  });

  it('says so when retention has cleared the text, and cannot retry it', async () => {
    const { service, add } = setup();
    const row = await add({ status: DocumentEmailStatus.FAILED, payloadJson: {} });
    expect(await service.detail(user, row.id)).toMatchObject({ contentCleared: true, canRetry: false });
  });

  it('cannot retry a mail whose file was not kept', async () => {
    const { service, add } = setup();
    const row = await add({ status: DocumentEmailStatus.FAILED, payloadJson: { kind: 'prepared', transientAttachments: true }, subject: 'S', bodyHtml: '<p>x</p>', bodyText: 'x' });
    expect(await service.detail(user, row.id)).toMatchObject({ canRetry: false });
  });

  it("does not open another workspace's email", async () => {
    const { service, add } = setup();
    const row = await add({ companyId: OTHER });
    await expect(service.detail(user, row.id)).rejects.toThrow(NotFoundException);
  });
});

describe('EmailActivityService: trying again', () => {
  it('reopens a failed email and sends it', async () => {
    const { service, add, outbox, documentEmail } = setup();
    const row = await add({ status: DocumentEmailStatus.FAILED, failureCode: 'NO_SENDER', lastError: 'x' });
    documentEmail.processOutbox.mockResolvedValue({ sent: true, emailStatus: 'sent' });
    expect(await service.retry(user, row.id)).toMatchObject({ ok: true, status: 'sent' });
    expect(documentEmail.processOutbox).toHaveBeenCalledWith(row.id, 'u-1');
    expect(outbox.get(row.id)).toMatchObject({ status: DocumentEmailStatus.PENDING_PDF, failureCode: null, lastError: null });
  });

  it('reopens mail that holds its own content at the sending step', async () => {
    const { service, add, outbox, documentEmail } = setup();
    const row = await add({ status: DocumentEmailStatus.FAILED, payloadJson: { kind: 'prepared' } });
    documentEmail.processOutbox.mockResolvedValue({ sent: true, emailStatus: 'sent' });
    await service.retry(user, row.id);
    expect(outbox.get(row.id).status).toBe(DocumentEmailStatus.PENDING_SEND);
  });

  it('only retries a failed email', async () => {
    const { service, add, documentEmail } = setup();
    const row = await add();
    await expect(service.retry(user, row.id)).rejects.toThrow('Only an email that failed can be tried again.');
    expect(documentEmail.processOutbox).not.toHaveBeenCalled();
  });

  it('refuses a mail whose file or content is not kept', async () => {
    const { service, add } = setup();
    const file = await add({ status: DocumentEmailStatus.FAILED, payloadJson: { kind: 'prepared', transientAttachments: true } });
    await expect(service.retry(user, file.id)).rejects.toThrow(/carried a file that is not kept/);
    const cleared = await add({ status: DocumentEmailStatus.FAILED, payloadJson: {} });
    await expect(service.retry(user, cleared.id)).rejects.toThrow(/no longer kept/);
  });

  it('tells the person why it still cannot be sent', async () => {
    const { service, add, outbox, documentEmail, businessMail } = setup();
    const row = await add({ status: DocumentEmailStatus.FAILED });
    documentEmail.processOutbox.mockImplementation(async () => {
      outbox.get(row.id).status = DocumentEmailStatus.FAILED;
      throw new Error('buyer@acme.test no longer receives email from your workspace');
    });
    await expect(service.retry(user, row.id)).rejects.toThrow(/no longer receives email/);
    expect(businessMail.scheduleRetry).not.toHaveBeenCalled();
  });

  it('leaves a failure that can pass to the background retries', async () => {
    const { service, add, outbox, documentEmail, businessMail } = setup();
    const row = await add({ status: DocumentEmailStatus.FAILED });
    documentEmail.processOutbox.mockImplementation(async () => {
      outbox.get(row.id).status = DocumentEmailStatus.PENDING_SEND;
      throw new Error('connect ECONNRESET');
    });
    await expect(service.retry(user, row.id)).rejects.toThrow(BadRequestException);
    expect(businessMail.scheduleRetry).toHaveBeenCalledWith(row.id, expect.any(String));
  });
});

describe('EmailActivityService: blocked addresses', () => {
  it("lists only this workspace's and unblocks only its own", async () => {
    const { service } = setup();
    expect((await service.blocked(user)).map((b) => b.email)).toEqual(['bounced@x.test']);
    await expect(service.unblock(user, 's-2')).rejects.toThrow(NotFoundException);
    expect(await service.unblock(user, 's-1')).toEqual({ ok: true });
    expect(await service.blocked(user)).toEqual([]);
  });
});
