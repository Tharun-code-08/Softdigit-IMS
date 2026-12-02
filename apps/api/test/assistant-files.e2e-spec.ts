import type { INestApplication } from '@nestjs/common';
import { ImportStatus } from '@prisma/client';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Api = ReturnType<typeof authed>;
type Card = { id: string; taskNumber: number; type: string; summary: string; status: string };
type FileReply = { status: 'draft' | 'checking' | 'problem'; reply: string; importId?: string; draft?: Card | null; link?: string };

const csv = (rows: string[][]) => Buffer.from(rows.map((r) => r.join(',')).join('\n') + '\n');
let seq = 0;
const newKey = () => `ai2-${Date.now().toString(36)}-${++seq}-${Math.random().toString(36).slice(2, 8)}`;

/**
 * AI-2: a spreadsheet attached in the assistant panel goes through Data import (the BullMQ worker validates it)
 * and comes back as a draft card; approving confirms the import, cancelling cancels it.
 */
describe('Files attached in the assistant (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(300_000);
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };

  async function attach(api: Api, file: Buffer, name: string, opts: { message?: string; key?: string } = {}): Promise<FileReply> {
    const req = api.post('/api/v1/assistant/files').set('Idempotency-Key', opts.key ?? newKey());
    if (opts.message) req.field('message', opts.message);
    let reply = ok<FileReply>(await req.attach('file', file, { filename: name, contentType: 'text/csv' }));
    // "Still checking": ask again, as the panel does.
    for (let i = 0; reply.status === 'checking' && i < 10; i += 1) reply = ok<FileReply>(await api.get(`/api/v1/assistant/files/${reply.importId}`));
    return reply;
  }

  async function settle(api: Api, id: string) {
    for (let i = 0; i < 240; i += 1) {
      const job = ok<{ status: ImportStatus }>(await api.get(`/api/v1/imports/${id}`));
      if (job.status !== ImportStatus.IMPORTING && job.status !== ImportStatus.VALIDATING) return job;
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error(`Import ${id} did not settle`);
  }

  it('turns a supplier list into a card that leaves out the bad row, and approving imports it once', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const tag = uniqueCode('AI2').slice(-8);
    const file = csv([
      ['Supplier code', 'Supplier name', 'Email'],
      [`A${tag}`, `Alpha ${tag}`, 'alpha@example.com'],
      [`B${tag}`, `Beta ${tag}`, 'not-an-email'],
      [`C${tag}`, `Gamma ${tag}`, ''],
    ]);
    const key = newKey();
    const reply = await attach(api, file, 'vendors.csv', { key });
    expect(reply.status).toBe('draft');
    expect(reply.draft).toMatchObject({ type: 'data_import.confirm', status: 'WAITING_APPROVAL' });
    expect(reply.reply).toContain('Add 2 suppliers from vendors.csv.');
    expect(reply.reply).toMatch(/1 row has problems and will be left out:\n• Row 3: /);
    // The card is the panel's pending draft, and a retry of the same upload gives the same card.
    expect(ok<{ draft: Card }>(await api.get('/api/v1/assistant/draft')).draft.id).toBe(reply.draft!.id);
    expect((await attach(api, file, 'vendors.csv', { key })).draft!.id).toBe(reply.draft!.id);

    const decision = ok<{ status: string; reply: string }>(await api.post(`/api/v1/assistant/drafts/${reply.draft!.id}/approve`));
    expect(decision).toMatchObject({ status: 'COMPLETED' });
    expect(decision.reply).toContain('Adding 2 suppliers from vendors.csv now.');
    expect((await settle(api, reply.importId!)).status).toMatch(/^COMPLETED/);
    expect(await asSystem(() => prisma.supplier.count({ where: { companyId: ctx.companyId, supplierName: { endsWith: tag } } }))).toBe(2);
    // Approving again does nothing more.
    expect(ok<{ reply: string }>(await api.post(`/api/v1/assistant/drafts/${reply.draft!.id}/approve`)).reply).toMatch(/already processed/);
  });

  it('asks which list a file is when it fits two, uses the user’s word, and cancelling frees the import', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const tag = uniqueCode('AI2').slice(-8);
    const file = csv([
      ['Code', 'Name', 'Phone'],
      [`P${tag}`, `Ravi ${tag}`, '9800000001'],
    ]);
    const unsure = await attach(api, file, 'people.csv');
    expect(unsure.status).toBe('problem');
    expect(unsure.reply).toMatch(/could be .*suppliers.* or .*customers|could be .*customers.* or .*suppliers/);
    expect(unsure.importId).toBeUndefined();

    const reply = await attach(api, file, 'people.csv', { message: 'these are my customers' });
    expect(reply.status).toBe('draft');
    expect(reply.reply).toContain('Add 1 customer from people.csv.');
    expect(ok<{ status: string }>(await api.post(`/api/v1/assistant/drafts/${reply.draft!.id}/cancel`)).status).toBe('CANCELLED');
    expect(ok<{ status: ImportStatus }>(await api.get(`/api/v1/imports/${reply.importId}`)).status).toBe(ImportStatus.CANCELLED);
    expect(await asSystem(() => prisma.customer.count({ where: { shop: { companyId: ctx.companyId }, customerName: { endsWith: tag } } }))).toBe(0);
  });

  it('takes a photo through the same button, checks its bytes, and says plainly when reading is not set up (AI-3)', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
    const send = (name: string, bytes: Buffer, type: string) => api.post('/api/v1/assistant/files').set('Idempotency-Key', newKey()).attach('file', bytes, { filename: name, contentType: type });

    // This environment has no AI_VISION_PROVIDER: the panel is told so, and nothing is drafted.
    expect(ok<{ readsDocuments: boolean }>(await api.get('/api/v1/assistant/status')).readsDocuments).toBe(false);
    expect(ok<{ kind: string; status: string; reply: string }>(await send('bill.png', png, 'image/png'))).toMatchObject({ kind: 'document', status: 'not_configured', reply: expect.stringContaining('isn’t set up yet') });
    // A PNG named .pdf, and a file type the button does not take, are refused.
    expect((await send('bill.pdf', png, 'application/pdf')).status).toBe(400);
    expect((await send('notes.txt', Buffer.from('hello'), 'text/plain')).status).toBe(400);
  });

  it('names missing columns, and keeps another company out of the import', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const missing = await attach(api, csv([['SKU', 'Item name', 'Selling price'], ['X1', 'Pen', '10']]), 'items.csv', { message: 'my products' });
    expect(missing).toMatchObject({ status: 'problem', link: '/imports' });
    expect(missing.reply).toContain('no column for Category, Cost price');

    const tag = uniqueCode('AI2').slice(-8);
    const reply = await attach(api, csv([['Supplier code', 'Supplier name'], [`D${tag}`, `Delta ${tag}`]]), 'one.csv');
    expect(reply.status).toBe('draft');
    const other = await seedWorkflowMasterData(app);
    expect((await authed(app, other.token).get(`/api/v1/assistant/files/${reply.importId}`)).status).toBe(404);
    expect((await authed(app, other.token).post(`/api/v1/assistant/drafts/${reply.draft!.id}/approve`)).status).toBe(404);
  });
});
