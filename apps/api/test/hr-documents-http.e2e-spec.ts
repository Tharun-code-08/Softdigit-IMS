import { randomUUID } from 'crypto';
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RoleName } from '@prisma/client';
import sharp from 'sharp';
import request = require('supertest');
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { unwrap } from './helpers/e2e-http';
import { openHr } from './helpers/open-hr';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Json = Record<string, any>;
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF');

/** Documents over real HTTP with every guard of the server and a real folder of files. The rules: hr-documents.e2e-spec.ts. */
describe('Documents of employees over HTTP (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let owner: WorkflowContext;
  let folder: string;
  let asha: string;
  const env = { MFA_REQUIRED_ROLES: '', SECRET_VAULT_KEYS: `hr1:${Buffer.alloc(32, 1).toString('base64')}`, SECRET_VAULT_ACTIVE_KEY: 'hr1' };
  const saved = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  jest.setTimeout(180_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    Object.assign(process.env, env);
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    owner = await seedWorkflowMasterData(app);
    await openHr(prisma, owner.user.id);
    folder = join(app.get(ConfigService).get<string>('UPLOAD_STORAGE_DIR', './storage/uploads'), `tenant-${owner.companyId}`);
    asha = unwrap<{ id: string }>((await send(owner.token, 'post', '/employees', { name: 'Asha', employeeCode: 'D-1' }).expect(201)).body)!.id;
  });
  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (folder) rmSync(folder, { recursive: true, force: true });
    if (app) await app.close();
  });

  const flag = (name: 'hr-office' | 'hr-people', on: boolean) => app.get(FeatureFlagsService, { strict: false }).setEnabled(owner.companyId, name, on);
  const send = (token: string, method: 'get' | 'post' | 'patch', path: string, body?: Json) => request(app.getHttpServer())[method](`/api/v1${path}`).set('Authorization', `Bearer ${token}`).send(body);
  const documents = (token: string, method: 'get' | 'post' | 'patch' = 'get', path = '', body?: Json, person = asha) => send(token, method, `/employees/${person}/documents${path}`, body);
  function add(token: string, { file = PDF, person = asha, ...fields }: Json = {}) {
    const sent = request(app.getHttpServer()).post(`/api/v1/employees/${person}/documents`).set('Authorization', `Bearer ${token}`);
    for (const [name, value] of Object.entries({ kind: 'CONTRACT', key: randomUUID(), ...fields })) sent.field(name, String(value));
    return sent.attach('file', file, { filename: 'whatever.bin', contentType: 'application/octet-stream' });
  }
  const added = async (token: string, more: Json = {}) => unwrap<Json>((await add(token, more).expect(200)).body)!;
  /** Status with the code and the named field of a refusal, or the status alone. */
  const answer = async (sent: request.Test) => {
    const { status, body } = await sent;
    return [status, body.error?.code, body.error?.details?.field].filter(Boolean).join(' ');
  };
  /** Somebody else of the company with an open HR door. */
  async function login(role: RoleName, marks: Json = {}) {
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
    const { id } = await prisma.user.create({ data: { name: `The ${role}`, email: `documents-${randomUUID().slice(0, 8)}@e2e.local`, passwordHash: 'x', roleId, shopId: owner.shopId } });
    await prisma.companyMembership.update({ where: { userId_companyId: { userId: id, companyId: owner.companyId } }, data: marks });
    const { accessToken } = await app.get(AuthService, { strict: false }).issueSessionForUser(id);
    await openHr(prisma, id);
    return { id, token: accessToken as string };
  }

  it('are closed until the company has them', async () => {
    if (!E2E_DB_ENABLED) return;
    for (const sent of [documents(owner.token), add(owner.token), documents(owner.token, 'post', `/${randomUUID()}/open`)]) expect(await answer(sent)).toBe('403 NOT_SWITCHED_ON');
    await flag('hr-people', true);
    expect(unwrap((await documents(owner.token).expect(200)).body)).toEqual([]);
  });

  it('are added, opened, changed and deleted, and lie encrypted in the private folder', async () => {
    if (!E2E_DB_ENABLED) return;
    const key = randomUUID();
    const licence = await added(owner.token, { key, kind: 'ID_PROOF', title: 'Driving licence', endsOn: '2027-01-20', aadhaarCovered: true });
    expect(licence).toMatchObject({ kind: 'ID_PROOF', title: 'Driving licence', endsOn: '2027-01-20', type: 'PDF', size: PDF.length, version: 1, deleted: null });
    expect(await added(owner.token, { key, kind: 'ID_PROOF', aadhaarCovered: true })).toMatchObject({ id: licence.id });
    const files = readdirSync(join(folder, 'hr-documents'));
    expect(files).toHaveLength(1);
    expect(readFileSync(join(folder, 'hr-documents', files[0])).includes('PDF')).toBe(false);

    const opened = await documents(owner.token, 'post', `/${licence.id}/open`).buffer(true).parse((res, done) => {
      const parts: Buffer[] = [];
      res.on('data', (part: Buffer) => parts.push(part)).on('end', () => done(null, Buffer.concat(parts)));
    }).expect(200);
    expect(Buffer.compare(opened.body, PDF)).toBe(0);
    expect(opened.headers).toMatchObject({ 'content-type': 'application/pdf', 'cache-control': 'no-store' });
    expect(opened.headers['content-disposition']).toMatch(/^attachment; filename="[a-z-]+\.pdf"$/);

    expect(unwrap((await documents(owner.token, 'patch', `/${licence.id}`, { title: null, version: 1 }).expect(200)).body)).toMatchObject({ title: null, endsOn: '2027-01-20', version: 2 });
    expect(await answer(documents(owner.token, 'post', `/${licence.id}/delete`, { reason: 'Old', version: 1 }))).toBe('409 CHANGED_MEANWHILE');
    expect(unwrap((await documents(owner.token, 'post', `/${licence.id}/delete`, { reason: 'Old', version: 2 }).expect(200)).body)).toMatchObject({ title: null, deleted: { reason: 'Old', at: expect.any(String) } });
    expect(readdirSync(join(folder, 'hr-documents'))).toEqual([]);
    expect(await answer(documents(owner.token, 'post', `/${licence.id}/open`))).toBe('404 NOT_FOUND');
    const lines = unwrap<Json[]>((await send(owner.token, 'get', `/hr-history?employeeId=${asha}`).expect(200)).body)!;
    expect(lines.map(({ action }) => action).sort()).toEqual(['DOCUMENT_ADDED', 'DOCUMENT_DELETED', 'DOCUMENT_OPENED', 'EMPLOYEE_ADDED']);
  });

  it('a picture is drawn again, and what is wrong is said with its field', async () => {
    if (!E2E_DB_ENABLED) return;
    const png = await sharp({ create: { width: 60, height: 40, channels: 3, background: '#804020' } }).png().toBuffer();
    expect(await added(owner.token, { file: png, kind: 'CERTIFICATE' })).toMatchObject({ type: 'PNG' });
    expect(await answer(add(owner.token, { kind: 'ID_PROOF' }))).toBe('400 COVER_AADHAAR aadhaarCovered');
    expect(await answer(add(owner.token, { file: Buffer.from('MZ is no document') }))).toBe('400 BAD_DOCUMENT file');
    expect(await answer(add(owner.token, { file: Buffer.concat([PDF, Buffer.alloc(5 * 1024 * 1024)]) }))).toBe('400 BAD_DOCUMENT file');
    expect(await answer(add(owner.token, { kind: 'MEDICAL' }))).toBe('400 BAD_REQUEST kind');
    expect(await answer(documents(owner.token, 'get', '', undefined, randomUUID()))).toBe('404 NOT_FOUND');
  });

  it('opening needs a fresh code; the list and a change do not', async () => {
    if (!E2E_DB_ENABLED) return;
    await flag('hr-office', true);
    const letter = await added(owner.token, { kind: 'APPOINTMENT_LETTER' });
    await prisma.session.updateMany({ where: { userId: owner.user.id }, data: { hrCodeAt: new Date(Date.now() - 6 * 60_000) } });
    expect(await answer(documents(owner.token, 'post', `/${letter.id}/open`))).toBe('403 HR_CODE_REQUIRED');
    await documents(owner.token).expect(200);
    await documents(owner.token, 'patch', `/${letter.id}`, { title: 'Letter of 2024', version: 1 }).expect(200);
    await openHr(prisma, owner.user.id);
    await documents(owner.token, 'post', `/${letter.id}/open`).expect(200);
    // A locked HR shows nothing at all.
    await prisma.session.updateMany({ where: { userId: owner.user.id }, data: { hrUsedAt: new Date(Date.now() - 31 * 60_000) } });
    expect(await answer(documents(owner.token))).toBe('403 HR_LOCKED');
    await openHr(prisma, owner.user.id);
  });

  it('are for the Owner and HR; nobody else learns that there is one', async () => {
    if (!E2E_DB_ENABLED) return;
    const letter = await added(owner.token, { kind: 'APPOINTMENT_LETTER' });
    const hr = await login(RoleName.SALES, { isHr: true });
    await documents(hr.token).expect(200);
    await documents(hr.token, 'post', `/${letter.id}/open`).expect(200);
    await added(hr.token);

    for (const role of [RoleName.ACCOUNTANT, RoleName.ADMIN, RoleName.VIEWER, RoleName.STAFF]) {
      const { token } = await login(role);
      for (const sent of [documents(token), add(token), documents(token, 'patch', `/${letter.id}`, { title: 'x' }), documents(token, 'post', `/${letter.id}/open`), documents(token, 'post', `/${letter.id}/delete`, { reason: 'x' })]) expect([role, (await sent).status]).toEqual([role, 403]);
    }
    await request(app.getHttpServer()).get(`/api/v1/employees/${asha}/documents`).expect(401);

    const own = unwrap<{ id: string }>((await send(owner.token, 'post', '/employees', { name: 'Meena', employeeCode: 'D-2', userId: hr.id }).expect(201)).body)!.id;
    await added(owner.token, { person: own });
    expect(unwrap((await documents(hr.token, 'get', '', undefined, own).expect(200)).body)).toHaveLength(1);
    expect(await answer(add(hr.token, { person: own }))).toBe('403 OWN_RECORD');

    await prisma.employee.update({ where: { id: asha }, data: { payHiddenAt: new Date() } });
    expect(await answer(documents(hr.token))).toBe('403 PAY_HIDDEN');
    await documents(owner.token).expect(200);
  });
});
