import { randomUUID } from 'crypto';
import { INestApplication } from '@nestjs/common';
import { BillingCycle, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import request = require('supertest');
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { authed, login, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

/**
 * Comments and files are private to a company. Meaningful only when the database role does not bypass RLS (CI runs it
 * that way).
 */
describe('Record comments (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let companyA: string;
  let companyB: string;
  const created: string[] = [];

  const asCompany = <T>(companyId: string, fn: () => Promise<T>) =>
    TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await fn());

  const createCompany = async () => {
    const tag = randomUUID().slice(0, 8).toUpperCase();
    const company = await prisma.company.create({
      data: {
        companyCode: `CMT-${tag}`,
        companyName: `Comments ${tag}`,
        subscriptionPlan: SubscriptionPlan.PLUS,
        subscriptionStatus: SubscriptionStatus.ACTIVE,
        billingCycle: BillingCycle.YEARLY,
      },
    });
    created.push(company.id);
    return company.id;
  };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    companyA = await createCompany();
    companyB = await createCompany();
  });

  afterAll(async () => {
    if (!E2E_DB_ENABLED) return;
    try {
      await deleteTestCompanies(prisma, created);
    } finally {
      await app.close();
    }
  });

  it('keeps one company’s comments and files away from another', async () => {
    if (!E2E_DB_ENABLED) return;
    const recordId = randomUUID();
    const comment = await asCompany(companyA, () =>
      prisma.recordComment.create({
        data: {
          companyId: companyA,
          recordType: 'PRODUCT',
          recordId,
          authorId: randomUUID(),
          body: 'private to A',
          key: randomUUID(),
          attachments: { create: [{ companyId: companyA, key: randomUUID(), fileName: 'quote.pdf' }] },
        },
      }),
    );

    const seenFromB = await asCompany(companyB, async () => ({
      comments: await prisma.recordComment.findMany({ where: { recordId } }),
      files: await prisma.recordAttachment.findMany({ where: { commentId: comment.id } }),
    }));
    expect(seenFromB).toEqual({ comments: [], files: [] });
    expect(await asCompany(companyA, () => prisma.recordComment.count({ where: { recordId } }))).toBe(1);
  });

  it('refuses a row written for another company', async () => {
    if (!E2E_DB_ENABLED) return;
    await expect(
      asCompany(companyB, () =>
        prisma.recordComment.create({
          data: { companyId: companyA, recordType: 'PRODUCT', recordId: randomUUID(), authorId: randomUUID(), key: randomUUID() },
        }),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  describe('over HTTP', () => {
    let owner: WorkflowContext;
    let stranger: WorkflowContext;
    let employeeToken: string;
    let base: string;
    const PDF = Buffer.from('%PDF-1.7\n% a supplier quote\n');
    const binary = (res: NodeJS.ReadableStream, done: (error: Error | null, body: Buffer) => void) => {
      const parts: Buffer[] = [];
      res.on('data', (part: Buffer) => parts.push(part));
      res.on('end', () => done(null, Buffer.concat(parts)));
    };

    beforeAll(async () => {
      if (!E2E_DB_ENABLED) return;
      owner = await seedWorkflowMasterData(app);
      stranger = await seedWorkflowMasterData(app);
      // Not added to `created`: the workflow fixture companies are left, as in the workflow suites.
      const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.EMPLOYEE } });
      const email = `emp-${randomUUID().slice(0, 8)}@e2e.local`;
      await prisma.user.create({
        data: { name: 'Store employee', email, passwordHash: await bcrypt.hash('Employee@123', 4), roleId: role.id, shopId: owner.shopId, isActive: true },
      });
      employeeToken = (await login(app, email, 'Employee@123')).accessToken;
      base = `/api/v1/products/${owner.productId}/comments`;
    });

    it('keeps a comment with its file and gives the same bytes back', async () => {
      if (!E2E_DB_ENABLED) return;
      const api = authed(app, owner.token);
      const sent = { key: randomUUID(), body: 'Quote attached', files: [{ key: randomUUID(), name: 'ரசீது.pdf', size: PDF.length }] };

      const added = unwrap<{ id: string; files: { id: string; state: string }[] }>((await api.post(base).send(sent).expect(201)).body);
      // Sent twice, kept once.
      expect(unwrap<{ id: string }>((await api.post(base).send(sent).expect(201)).body).id).toBe(added.id);
      const fileUrl = `${base}/${added.id}/files/${added.files[0].id}`;
      await api.get(fileUrl).expect(404);
      await api.post(fileUrl).attach('file', PDF, 'quote.pdf').expect(201);

      const download = await api.get(fileUrl).buffer(true).parse(binary).expect(200);
      expect(download.body).toEqual(PDF);
      expect(download.headers['content-type']).toBe('application/pdf');
      expect(download.headers['content-disposition']).toBe(`attachment; filename*=UTF-8''${encodeURIComponent('ரசீது')}.pdf`);
      const listed = unwrap<{ body: string; files: { state: string; preview: string }[] }[]>((await api.get(base).expect(200)).body);
      expect(listed).toEqual([expect.objectContaining({ body: 'Quote attached', files: [expect.objectContaining({ state: 'READY', preview: 'pdf' })] })]);

      // Another company: nothing, by any address.
      const other = authed(app, stranger.token);
      await other.get(base).expect(404);
      await other.get(fileUrl).expect(404);
      await other.delete(`${base}/${added.id}`).expect(404);
      await request(app.getHttpServer()).get(fileUrl).expect(401);

      // Someone who only reads products may read and add here, but not delete another person's.
      const employee = authed(app, employeeToken);
      await employee.get(fileUrl).expect(200);
      await employee.post(base).send({ key: randomUUID(), body: 'Seen' }).expect(201);
      await employee.delete(`${base}/${added.id}`).expect(403);

      await api.delete(`${base}/${added.id}`).expect(200);
      await api.get(fileUrl).expect(404);
    });

    it('lets anyone who can open a record add a comment with a file', async () => {
      if (!E2E_DB_ENABLED) return;
      const api = authed(app, owner.token);
      const order = unwrap<{ id: string }>(
        (
          await api
            .post('/api/v1/purchase-orders')
            .send({ poDate: todayDateString(), shopId: owner.shopId, supplier: 'One Time Supplier', oneTimeSupplierName: 'Ravi Traders', oneTimeSupplierPhone: '98765 43210', items: [{ productId: owner.productId, orderQty: 1, rate: 5 }] })
            .expect(201)
        ).body,
      );
      const opened: string[] = [];
      for (const name of [RoleName.VIEWER, RoleName.EMPLOYEE, RoleName.SALES, RoleName.ACCOUNTANT]) {
        const role = await prisma.role.findFirstOrThrow({ where: { name } });
        const email = `add-${randomUUID().slice(0, 8)}@e2e.local`;
        await prisma.user.create({
          data: { name, email, passwordHash: await bcrypt.hash('Person@123', 4), roleId: role.id, shopId: owner.shopId, isActive: true },
        });
        const person = authed(app, (await login(app, email, 'Person@123')).accessToken);
        const records = [
          { kind: 'product', open: `/api/v1/products/${owner.productId}` },
          { kind: 'purchase order', open: `/api/v1/purchase-orders/${order.id}` },
        ];
        for (const record of records) {
          const address = `${record.open}/comments`;
          const sent = { key: randomUUID(), body: `From ${name}`, files: [{ key: randomUUID(), name: 'quote.pdf', size: PDF.length }] };
          if ((await person.get(record.open)).status !== 200) {
            await person.post(address).send(sent).expect(403);
            continue;
          }
          opened.push(`${name} ${record.kind}`);
          const added = unwrap<{ id: string; files: { id: string }[] }>((await person.post(address).send(sent).expect(201)).body);
          const fileUrl = `${address}/${added.id}/files/${added.files[0].id}`;
          await person.post(fileUrl).attach('file', PDF, 'quote.pdf').expect(201);
          await person.get(fileUrl).expect(200);
        }
      }
      expect(opened).toEqual(expect.arrayContaining(['VIEWER product', 'EMPLOYEE product', 'SALES product', 'ACCOUNTANT product']));
      console.log(`added a comment and a file: ${opened.join(', ')}`);
    });

    it('refuses someone who may not open the record, and a program', async () => {
      if (!E2E_DB_ENABLED) return;
      const po = `/api/v1/purchase-orders/${randomUUID()}/comments`;
      await authed(app, employeeToken).post(po).send({ key: randomUUID(), body: 'x' }).expect(403);
      await authed(app, employeeToken).get(po).expect(403);
      await authed(app, owner.token).get(po).expect(404);
      await authed(app, owner.token)
        .post(base)
        .send({ key: randomUUID(), files: [{ key: randomUUID(), name: 'run.exe', size: 4 }] })
        .expect(400);
    });

    it('keeps one store’s comments and files away from a person of another store', async () => {
      if (!E2E_DB_ENABLED) return;
      const api = authed(app, owner.token);
      const order = unwrap<{ id: string }>(
        (
          await api
            .post('/api/v1/purchase-orders')
            .send({ poDate: todayDateString(), shopId: owner.shopId, supplier: 'One Time Supplier', oneTimeSupplierName: 'Ravi Traders', oneTimeSupplierPhone: '98765 43210', items: [{ productId: owner.productId, orderQty: 3, rate: 5 }] })
            .expect(201)
        ).body,
      );
      const po = `/api/v1/purchase-orders/${order.id}/comments`;
      const made = async (address: string) => {
        const added = unwrap<{ id: string; files: { id: string }[] }>(
          (await api.post(address).send({ key: randomUUID(), body: 'Store one only', files: [{ key: randomUUID(), name: 'quote.pdf', size: PDF.length }] }).expect(201)).body,
        );
        const fileUrl = `${address}/${added.id}/files/${added.files[0].id}`;
        await api.post(fileUrl).attach('file', PDF, 'quote.pdf').expect(201);
        return fileUrl;
      };
      const poFile = await made(po);
      const productFile = await made(base);

      const second = await asCompany(owner.companyId, () =>
        prisma.shop.create({ data: { shopNumber: `S2-${randomUUID().slice(0, 8)}`, shopName: 'Second store', address: '3 Road', contactPerson: 'Lead', mobile: '+94771234560', email: `s2-${randomUUID().slice(0, 8)}@e2e.local`, companyId: owner.companyId, isActive: true } }),
      );
      const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.VIEWER } });
      const email = `far-${randomUUID().slice(0, 8)}@e2e.local`;
      await prisma.user.create({
        data: { name: 'Far viewer', email, passwordHash: await bcrypt.hash('Viewer@123', 4), roleId: role.id, shopId: second.id, isActive: true },
      });
      const far = authed(app, (await login(app, email, 'Viewer@123')).accessToken);

      await far.get(po).expect(403);
      await far.get(poFile).expect(403);
      // The product is stocked only in the first store, so for this person it does not exist.
      await far.get(`/api/v1/products/${owner.productId}`).expect(404);
      await far.get(base).expect(404);
      await far.get(productFile).expect(404);
      await far.post(base).send({ key: randomUUID(), body: 'x' }).expect(404);
    });
  });
});
