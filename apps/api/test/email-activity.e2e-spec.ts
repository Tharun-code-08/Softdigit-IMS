import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { BillingCycle, DocumentEmailStatus, DocumentEmailTrigger, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import request = require('supertest');
import { CSRF_COOKIE_NAME } from '../src/common/guards/csrf.guard';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { unwrap } from './helpers/e2e-http';

type Company = { companyId: string; shopId: string; ownerEmail: string; viewerEmail: string };
type Session = { accessToken: string; cookieHeader: string; csrf: string };

const BASE = '/api/v1/email-activity';

/**
 * Communication -> Email activity over real HTTP and the real database: a workspace sees its own
 * business mail and nobody else's (row-level security plus the company filter), the filters and
 * paging hold, a failed email is tried again from what was stored, an unblocked address can be
 * mailed again, and a role without the audit permission is refused.
 */
describe('Email activity (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let a: Company;
  let b: Company;
  const password = 'Email-Activity-Pass-2027!';
  const created: string[] = [];
  jest.setTimeout(120_000);

  const signIn = async (email: string): Promise<Session> => {
    const res = await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email, password }).expect(201);
    const jar = ((res.get('Set-Cookie') as string[] | undefined) ?? []).map((c) => c.split(';')[0]);
    const csrf = jar.find((c) => c.startsWith(`${CSRF_COOKIE_NAME}=`))?.split('=').slice(1).join('=') ?? '';
    const data = unwrap<{ accessToken: string }>(res.body) as { accessToken: string };
    return { accessToken: data.accessToken, cookieHeader: jar.join('; '), csrf: decodeURIComponent(csrf) };
  };
  const as = (session: Session, method: 'get' | 'post' | 'delete', url: string) =>
    request(app.getHttpServer())[method](url)
      .set('Authorization', `Bearer ${session.accessToken}`)
      .set('Cookie', session.cookieHeader)
      .set('X-CSRF-Token', session.csrf);

  const createCompany = async (): Promise<Company> => {
    const tag = randomUUID().slice(0, 8).toUpperCase();
    const owner = await prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } });
    const viewer = await prisma.role.findFirstOrThrow({ where: { name: RoleName.VIEWER } });
    const company = await prisma.company.create({
      data: {
        companyCode: `EA-${tag}`, companyName: `Activity ${tag}`, subscriptionPlan: SubscriptionPlan.PRO, subscriptionStatus: SubscriptionStatus.ACTIVE,
        billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: new Date(Date.now() + 30 * 864e5),
      },
    });
    created.push(company.id);
    const shop = await prisma.shop.create({ data: { companyId: company.id, shopNumber: `EA-${tag}`, shopName: `Shop ${tag}`, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `ea-${tag.toLowerCase()}@e2e.local` } });
    const ownerEmail = `ea-owner-${tag.toLowerCase()}@e2e.local`;
    const viewerEmail = `ea-viewer-${tag.toLowerCase()}@e2e.local`;
    const hash = await bcrypt.hash(password, 4);
    await prisma.user.create({ data: { name: `Owner ${tag}`, email: ownerEmail, passwordHash: hash, roleId: owner.id, shopId: shop.id } });
    await prisma.user.create({ data: { name: `Viewer ${tag}`, email: viewerEmail, passwordHash: hash, roleId: viewer.id, shopId: shop.id } });
    return { companyId: company.id, shopId: shop.id, ownerEmail, viewerEmail };
  };

  const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);
  const addMail = (company: Company, over: Partial<Parameters<PrismaService['documentEmailOutbox']['create']>[0]['data']> = {}) =>
    prisma.documentEmailOutbox.create({
      data: {
        companyId: company.companyId,
        shopId: company.shopId,
        entityType: 'invoice',
        entityId: randomUUID(),
        documentNumber: `INV-${randomUUID().slice(0, 5)}`,
        templateId: 'invoice_created',
        recipient: 'buyer@e2e.local',
        status: DocumentEmailStatus.SENT,
        trigger: DocumentEmailTrigger.MANUAL,
        subject: 'Invoice from Acme',
        bodyText: 'Dear buyer',
        bodyHtml: '<p>Dear buyer</p>',
        payloadJson: { kind: 'prepared' },
        ...over,
      },
    });

  let session: Session;
  let viewerSession: Session;
  let failedRetryable: { id: string };
  let suppressed: { id: string };
  let bRow: { id: string };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.MFA_REQUIRED_ROLES = '';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    a = await createCompany();
    b = await createCompany();
    // Newest first: 3 min ago the failed mail, then a suppressed one, then older sent mail.
    failedRetryable = await addMail(a, { status: DocumentEmailStatus.FAILED, failureCode: 'NO_SENDER', lastError: 'No sender set up', subject: 'Failed one', documentNumber: 'INV-FAIL1', createdAt: minutesAgo(3), cc: ['accounts@e2e.local'] });
    suppressed = await addMail(a, { status: DocumentEmailStatus.FAILED, failureCode: 'SUPPRESSED', lastError: 'Address is blocked', recipient: 'gone@e2e.local', subject: 'To a blocked address', documentNumber: 'INV-SUPP1', createdAt: minutesAgo(5) });
    await addMail(a, { status: DocumentEmailStatus.DELIVERED, subject: 'Delivered one', documentNumber: 'INV-OK001', createdAt: minutesAgo(10), sentAt: minutesAgo(10), deliveredAt: minutesAgo(10) });
    await addMail(a, { entityType: 'purchase-order', templateId: 'purchase_order_supplier', recipient: 'supplier@e2e.local', status: DocumentEmailStatus.SENT, subject: 'PO to supplier', documentNumber: 'PO-0001', trigger: DocumentEmailTrigger.AUTO, createdAt: minutesAgo(20) });
    bRow = await addMail(b, { subject: 'Another workspace', documentNumber: 'INV-OTHER', createdAt: minutesAgo(1) });
    session = await signIn(a.ownerEmail);
    viewerSession = await signIn(a.viewerEmail);
  });

  afterAll(async () => {
    if (!app) return;
    await prisma.documentEmailOutbox.deleteMany({ where: { companyId: { in: created } } });
    await prisma.companyEmailSuppression.deleteMany({ where: { companyId: { in: created } } });
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: created } } });
    await deleteTestCompanies(prisma, created);
    await app.close();
  });

  it("lists the workspace's own mail, newest first, with its failure counts and kinds", async () => {
    if (!E2E_DB_ENABLED) return;
    const res = await as(session, 'get', BASE).expect(200);
    const data = unwrap<{ items: Array<{ subject: string }>; counts: { failed: number; queued: number; blocked: number }; types: string[] }>(res.body);
    expect(data.items.map((i) => i.subject)).toEqual(['Failed one', 'To a blocked address', 'Delivered one', 'PO to supplier']);
    // A refused address is counted apart from other failures: one failed, the blocked-address mail is not "failed".
    expect(data.counts).toEqual({ failed: 1, queued: 0, blocked: 0 });
    expect(data.types).toEqual(['invoice', 'purchase-order']);
  });

  it('filters by status, kind, how it was sent and a search', async () => {
    if (!E2E_DB_ENABLED) return;
    const subjects = async (query: string) => {
      const res = await as(session, 'get', `${BASE}?${query}`).expect(200);
      return unwrap<{ items: Array<{ subject: string }> }>(res.body).items.map((i) => i.subject);
    };
    expect(await subjects('status=suppressed')).toEqual(['To a blocked address']);
    expect(await subjects('status=failed')).toEqual(['Failed one']);
    expect(await subjects('status=delivered')).toEqual(['Delivered one']);
    expect(await subjects('type=purchase-order')).toEqual(['PO to supplier']);
    expect(await subjects('trigger=AUTO')).toEqual(['PO to supplier']);
    expect(await subjects('q=supplier%40e2e')).toEqual(['PO to supplier']);
    expect(await subjects('q=INV-OK001')).toEqual(['Delivered one']);
    await as(session, 'get', `${BASE}?status=nonsense`).expect(400);
  });

  it('pages with a cursor, with no email missing or shown twice', async () => {
    if (!E2E_DB_ENABLED) return;
    const first = unwrap<{ items: Array<{ id: string }>; nextCursor: string | null }>((await as(session, 'get', `${BASE}?take=3`).expect(200)).body);
    expect(first.items).toHaveLength(3);
    expect(first.nextCursor).toEqual(expect.any(String));
    const second = unwrap<{ items: Array<{ id: string }>; nextCursor: string | null }>((await as(session, 'get', `${BASE}?take=3&cursor=${first.nextCursor}`).expect(200)).body);
    expect(second.items).toHaveLength(1);
    expect(second.nextCursor).toBeNull();
    const ids = [...first.items, ...second.items].map((i) => i.id);
    expect(new Set(ids).size).toBe(4);
    await as(session, 'get', `${BASE}?cursor=not-a-cursor`).expect(400);
  });

  it("shows one email's content, and never another workspace's", async () => {
    if (!E2E_DB_ENABLED) return;
    const own = unwrap<{ html: string; cc: string[]; canRetry: boolean; failureCode: string }>((await as(session, 'get', `${BASE}/${failedRetryable.id}`).expect(200)).body);
    expect(own).toMatchObject({ html: '<p>Dear buyer</p>', cc: ['accounts@e2e.local'], canRetry: true, failureCode: 'NO_SENDER' });
    expect(own).not.toHaveProperty('payloadJson');
    await as(session, 'get', `${BASE}/${bRow.id}`).expect(404);
    await as(session, 'post', `${BASE}/${bRow.id}/retry`).expect(404);
  });

  it('tries a failed email again from what was stored, once', async () => {
    if (!E2E_DB_ENABLED) return;
    const res = await as(session, 'post', `${BASE}/${failedRetryable.id}/retry`).expect(201);
    expect(unwrap<{ ok: boolean }>(res.body).ok).toBe(true);
    const row = await prisma.documentEmailOutbox.findUniqueOrThrow({ where: { id: failedRetryable.id } });
    expect(row).toMatchObject({ status: DocumentEmailStatus.SENT, failureCode: null, lastError: null });
    // It is sent now: a second try is refused rather than sending the email again.
    await as(session, 'post', `${BASE}/${failedRetryable.id}/retry`).expect(400);
  });

  it("lists the workspace's blocked addresses and unblocks one, but not another workspace's", async () => {
    if (!E2E_DB_ENABLED) return;
    const mine = await prisma.companyEmailSuppression.create({ data: { companyId: a.companyId, email: 'gone@e2e.local', reason: 'BOUNCE', detail: 'mailbox does not exist' } });
    const theirs = await prisma.companyEmailSuppression.create({ data: { companyId: b.companyId, email: 'other@e2e.local', reason: 'COMPLAINT' } });
    const listed = unwrap<Array<{ email: string }>>((await as(session, 'get', `${BASE}/blocked`).expect(200)).body);
    expect(listed.map((r) => r.email)).toEqual(['gone@e2e.local']);
    await as(session, 'delete', `${BASE}/blocked/${theirs.id}`).expect(404);
    expect(await prisma.companyEmailSuppression.count({ where: { id: theirs.id } })).toBe(1);
    await as(session, 'delete', `${BASE}/blocked/${mine.id}`).expect(200);
    expect(unwrap<unknown[]>((await as(session, 'get', `${BASE}/blocked`).expect(200)).body)).toEqual([]);
  });

  it('refuses a role without the audit permission', async () => {
    if (!E2E_DB_ENABLED) return;
    await as(viewerSession, 'get', BASE).expect(403);
    await as(viewerSession, 'get', `${BASE}/${suppressed.id}`).expect(403);
    await as(viewerSession, 'post', `${BASE}/${suppressed.id}/retry`).expect(403);
    await request(app.getHttpServer()).get(BASE).expect(401);
  });
});
