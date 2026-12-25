import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import request = require('supertest');
import * as XLSX from 'xlsx';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { unwrap } from './helpers/e2e-http';
import { openHr } from './helpers/open-hr';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Json = Record<string, any>;
const HEADERS = ['Employee number', 'Full name', 'Joining day', 'Mobile number', 'Date of birth', 'Shop', 'Manager'];

/** New employees from an Excel file, over HTTP with every guard and a real database. What a row may hold: import-check.spec.ts. */
describe('Import of employees (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let owner: WorkflowContext;
  let shop: string;
  let nextMobile = 9_000_000_000;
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
    shop = (await prisma.shop.findUniqueOrThrow({ where: { id: owner.shopId } })).shopName;
  });
  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (app) await app.close();
  });

  const flag = (on: boolean) => app.get(FeatureFlagsService, { strict: false }).setEnabled(owner.companyId, 'hr-people', on);
  const get = (token: string, path: string) => request(app.getHttpServer()).get(`/api/v1${path}`).set('Authorization', `Bearer ${token}`);
  function send(token: string, what: 'check' | 'save', file: Buffer | null, fields: Record<string, string> = {}, name = 'people.xlsx', contentType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') {
    const sent = request(app.getHttpServer()).post(`/api/v1/employee-import/${what}`).set('Authorization', `Bearer ${token}`);
    for (const [field, value] of Object.entries(fields)) sent.field(field, value);
    return file ? sent.attach('file', file, { filename: name, contentType }) : sent.field('nothing', '1');
  }
  const check = async (file: Buffer, token = owner.token) => unwrap<Json>((await send(token, 'check', file).expect(200)).body)!;
  const save = (file: Buffer, checked: string, key: string = randomUUID(), token = owner.token) => send(token, 'save', file, { checked, key });
  const answer = async (sent: request.Test) => {
    const { status, body } = await sent;
    return [status, body.error?.code, body.error?.details?.field].filter(Boolean).join(' ');
  };
  const people = () => prisma.employee.count({ where: { companyId: owner.companyId } });
  /** One row with nothing to say about it; `more` for further columns. */
  const row = (name: string, more: Json = {}): Json => ({ 'Full name': name, 'Joining day': '04/03/2024', 'Mobile number': String(nextMobile++), 'Date of birth': '14/08/1996', Shop: shop, ...more });
  function xlsx(...rows: Json[]): Buffer {
    const headers = [...new Set([...HEADERS, ...rows.flatMap((one) => Object.keys(one))])];
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([headers, ...rows.map((one) => headers.map((header) => one[header] ?? null))]), 'Employees');
    return XLSX.write(book, { type: 'buffer', bookType: 'xlsx', compression: true }) as Buffer;
  }
  async function login(role: RoleName, marks: Json = {}) {
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
    const { id } = await prisma.user.create({ data: { name: `The ${role}`, email: `import-${randomUUID().slice(0, 8)}@e2e.local`, passwordHash: 'x', roleId, shopId: marks.shopId === null ? null : owner.shopId } });
    // The database adds the membership of somebody with a shop by itself.
    if (marks.isHr) await prisma.companyMembership.upsert({ where: { userId_companyId: { userId: id, companyId: owner.companyId } }, update: { isHr: true }, create: { userId: id, companyId: owner.companyId, roleId, isHr: true } });
    const { accessToken } = await app.get(AuthService, { strict: false }).issueSessionForUser(id);
    await openHr(prisma, id);
    return { id, token: accessToken as string };
  }

  it('is closed until the company has it', async () => {
    if (!E2E_DB_ENABLED) return;
    const file = xlsx(row('Asha Rao'));
    for (const sent of [get(owner.token, '/employee-import/template'), send(owner.token, 'check', file), save(file, 'a'.repeat(64))]) expect(await answer(sent)).toBe('403 NOT_SWITCHED_ON');
    await flag(true);
    expect(await check(file)).toMatchObject({ people: 1, errors: 0 });
  });

  it('gives a template with the shops and departments, whose example is not saved', async () => {
    if (!E2E_DB_ENABLED) return;
    await prisma.department.create({ data: { companyId: owner.companyId, name: '=Sales' } });
    const { body, headers } = await get(owner.token, '/employee-import/template').buffer(true).parse((res, done) => {
      const parts: Buffer[] = [];
      res.on('data', (part: Buffer) => parts.push(part)).on('end', () => done(null, Buffer.concat(parts)));
    }).expect(200);
    expect(headers).toMatchObject({ 'content-disposition': 'attachment; filename="new-employees.xlsx"', 'cache-control': 'no-store' });
    const book = XLSX.read(body, { type: 'buffer', cellFormula: true });
    expect(book.SheetNames).toEqual(['Employees', 'Shops and departments', 'How to']);
    const [[...header]] = XLSX.utils.sheet_to_json<string[]>(book.Sheets.Employees, { header: 1 });
    expect(header).toHaveLength(22);
    // Text, not a formula, whatever a department is called.
    expect(Object.values(book.Sheets['Shops and departments']).find((cell) => cell.v === '=Sales')).toMatchObject({ t: 's' });
    const checked = await check(body);
    expect(checked).toMatchObject({ people: 1, errors: 1 });
    expect(checked.rows[0]).toMatchObject({ row: 2, problems: [{ code: 'EXAMPLE_ROW' }] });
  });

  it('saves everybody in the file with their job, their numbers and a line in the history', async () => {
    if (!E2E_DB_ENABLED) return;
    const before = await people();
    const file = xlsx(
      row('Bala Kumar', { Manager: 'Chitra Devi', PAN: 'abcde1234f', 'PF number': '100200300400', 'Aadhaar last four digits': '0142', Department: 'Packing', Designation: 'Packer', 'Legal group': 'Worker', Apprentice: 'Yes' }),
      row('Chitra Devi', { 'Employee number': 'KK-2', Department: ' packing', 'Employment type': 'Part time' }),
    );
    const checked = await check(file);
    expect(checked).toMatchObject({ people: 2, errors: 0, newDepartments: ['Packing'] });
    expect(await people()).toBe(before);

    const key = randomUUID();
    const result = unwrap<Json>((await save(file, checked.checked, key).expect(200)).body)!;
    expect(result).toEqual({ people: 2, departments: 1, firstCode: expect.stringMatching(/\d+$/), lastCode: 'KK-2' });
    const stored = await prisma.employee.findMany({ where: { companyId: owner.companyId, name: { in: ['Bala Kumar', 'Chitra Devi'] } }, orderBy: { name: 'asc' }, include: { department: true, secrets: true, jobLines: true, homeShops: true } });
    const [bala, chitra] = stored;
    expect(bala).toMatchObject({ employeeCode: result.firstCode, reportsToId: chitra.id, department: { name: 'Packing' }, designation: 'Packer', shopId: owner.shopId, status: 'ACTIVE', isActive: true, payType: 'MONTHLY', basicSalary: null, createdById: owner.user.id });
    expect(bala.jobLines).toEqual([expect.objectContaining({ validFrom: null, applied: true, reportsToId: chitra.id, departmentId: bala.departmentId, legalGroup: 'WORKER', apprentice: true, ownFields: [] })]);
    expect(bala.homeShops).toEqual([expect.objectContaining({ validFrom: null, applied: true, shopId: owner.shopId })]);
    expect(chitra).toMatchObject({ departmentId: bala.departmentId, employmentType: 'PART_TIME', reportsToId: null });
    // Sealed, and shown as everywhere else.
    expect(bala.secrets.map(({ kind, hint }) => `${kind} ${hint}`).sort()).toEqual(['AADHAAR_LAST4 0142', 'PAN 234F', 'UAN 0400']);
    expect(JSON.stringify(bala.secrets)).not.toContain('100200300400');
    expect(unwrap<Json>((await request(app.getHttpServer()).post(`/api/v1/employees/${bala.id}/reveal`).set('Authorization', `Bearer ${owner.token}`).send({ field: 'panNumber' })).body)).toMatchObject({ value: 'ABCDE1234F' });

    const lines = unwrap<Json[]>((await get(owner.token, `/hr-history?employeeId=${bala.id}`).expect(200)).body)!;
    const added = lines.find(({ action }) => action === 'EMPLOYEE_ADDED')!;
    expect(added).toMatchObject({ reason: 'From an Excel file' });
    expect(Object.fromEntries(added.changes.map(({ field, to }: Json) => [field, to]))).toMatchObject({ name: 'Bala Kumar', departmentId: 'Packing', reportsToId: 'Chitra Devi', panNumber: '•••• 234F', legalGroup: 'WORKER', apprentice: 'true' });
    expect(await prisma.hrHistory.findMany({ where: { companyId: owner.companyId, action: 'DEPARTMENT_ADDED' }, select: { changes: true, reason: true } })).toEqual([{ changes: [{ field: 'department', from: null, to: 'Packing' }], reason: 'From an Excel file' }]);
    expect(await prisma.hrOwnerAlert.findMany({ where: { companyId: owner.companyId }, select: { kind: true } })).toEqual([{ kind: 'STAFF' }, { kind: 'STAFF' }]);
    // Numbers only: no names in what is kept of the file, or in the general audit log.
    const [audit] = await prisma.auditLog.findMany({ where: { companyId: owner.companyId, entityType: 'EMPLOYEE_IMPORT' } });
    expect(audit.newValues).toEqual({ people: 2, departments: 1 });

    // Pressed twice: the same answer, and nobody twice.
    expect(unwrap((await save(file, checked.checked, key).expect(200)).body)).toEqual(result);
    expect(await people()).toBe(before + 2);
    expect(await answer(save(xlsx(row('Somebody Else')), checked.checked, key))).toBe('409 KEY_USED');
    // With a new key it is a new check. It finds the number of one, and two managers of the same name for the other.
    const again = await save(file, checked.checked);
    expect(again.status).toBe(409);
    expect(again.body.error).toMatchObject({ code: 'CHECK_AGAIN', details: { checked: { errors: 2 } } });
    expect(again.body.error.details.checked.rows[0]).toMatchObject({ row: 1, problems: [{ code: 'SAME_FILE', kind: 'WARNING' }] });
  });

  it('saves nobody while one row is wrong, or when something changed since the check', async () => {
    if (!E2E_DB_ENABLED) return;
    const before = await people();
    const wrong = xlsx(row('Deepa Nair'), row('Elango Raj', { 'Joining day': '13/25/2026' }));
    const checked = await check(wrong);
    expect(checked).toMatchObject({ people: 2, errors: 1 });
    expect(await answer(save(wrong, checked.checked))).toBe('409 HAS_ERRORS');

    const good = xlsx(row('Fathima Begum', { 'Employee number': 'KK-9' }));
    const was = await check(good);
    await prisma.employee.create({ data: { companyId: owner.companyId, employeeCode: 'KK-9', name: 'Gopal' } });
    const refused = await save(good, was.checked);
    expect(refused.body.error).toMatchObject({ code: 'CHECK_AGAIN', details: { checked: { errors: 1, rows: [{ row: 2, problems: expect.arrayContaining([expect.objectContaining({ code: 'NUMBER_TAKEN' })]) }] } } });
    expect(await people()).toBe(before + 1);
    expect(await prisma.hrEmployeeImport.count({ where: { companyId: owner.companyId } })).toBe(1);
  });

  it('two at once: one key saves once, and two files get different numbers', async () => {
    if (!E2E_DB_ENABLED) return;
    const before = await people();
    const [one, two] = [xlsx(row('Hari One'), row('Hari Two')), xlsx(row('Indu One'), row('Indu Two'))];
    const [first, second] = [await check(one), await check(two)];
    const key = randomUUID();
    const answers = await Promise.all([save(one, first.checked, key), save(one, first.checked, key), save(two, second.checked)]);
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200]);
    expect(unwrap(answers[0].body)).toEqual(unwrap(answers[1].body));
    expect(await people()).toBe(before + 4);
  });

  it('refuses what is no such file, with the field', async () => {
    if (!E2E_DB_ENABLED) return;
    const file = xlsx(row('Jaya'));
    expect(await answer(send(owner.token, 'check', null))).toBe('400 BAD_FILE file');
    expect(await answer(send(owner.token, 'check', file, {}, 'people.csv'))).toBe('400 BAD_FILE file');
    expect(await answer(send(owner.token, 'check', Buffer.from('MZ is no workbook')))).toBe('400 BAD_FILE file');
    expect(await answer(send(owner.token, 'check', Buffer.concat([file, Buffer.alloc(2 * 1024 * 1024)])))).toBe('400 BAD_FILE file');
    expect(await answer(send(owner.token, 'check', xlsx()))).toBe('400 NO_PEOPLE file');
    // Some computers have a name of their own for an Excel file.
    expect(await answer(send(owner.token, 'check', file, {}, 'People.XLSX', 'application/x-msexcel'))).toBe('200');
    expect(await answer(send(owner.token, 'save', file, { checked: 'x', key: randomUUID() }))).toBe('400 BAD_REQUEST checked');
    expect(await answer(send(owner.token, 'save', file, { checked: 'a'.repeat(64), key: 'x' }))).toBe('400 BAD_REQUEST key');
  });

  it('is for the Owner and HR, and private numbers for those who may see them', async () => {
    if (!E2E_DB_ENABLED) return;
    await app.get(FeatureFlagsService, { strict: false }).setEnabled(owner.companyId, 'hr-office', true);
    const file = xlsx(row('Kavitha', { PAN: 'ABCDE1234F' }));
    // HR without a shop of their own: the numbers come from the oldest shop.
    const hr = await login(RoleName.VIEWER, { isHr: true, shopId: null });
    const checked = await check(file, hr.token);
    expect(checked.errors).toBe(0);
    await save(file, checked.checked, randomUUID(), hr.token).expect(200);
    for (const role of [RoleName.ADMIN, RoleName.ACCOUNTANT, RoleName.STAFF]) {
      const { token } = await login(role);
      expect({ role, codes: [await answer(get(token, '/employee-import/template')), await answer(send(token, 'check', file))].map((code) => code.slice(0, 3)) }).toEqual({ role, codes: ['403', '403'] });
    }
    expect((await request(app.getHttpServer()).get('/api/v1/employee-import/template')).status).toBe(401);
    await app.get(FeatureFlagsService, { strict: false }).setEnabled(owner.companyId, 'hr-office', false);
  });

  it('keeps who took the list with them, how many people and which filters, and never what was searched', async () => {
    if (!E2E_DB_ENABLED) return;
    const tell = (token: string, body: Json) => request(app.getHttpServer()).post('/api/v1/employees/exported').set('Authorization', `Bearer ${token}`).send(body);
    const { id, token } = await login(RoleName.ADMIN);
    await tell(token, { people: 12, filters: { status: 'ACTIVE', searched: true } }).expect(204);
    expect(await answer(tell(token, { people: 12, filters: { search: 'Asha' } }))).toBe('400 BAD_REQUEST');
    const kept = await prisma.auditLog.findMany({ where: { companyId: owner.companyId, action: 'EXPORT_REPORT', entityType: 'EMPLOYEE' } });
    expect(kept.map(({ userId, newValues }) => ({ userId, newValues }))).toEqual([{ userId: id, newValues: { people: 12, filters: { status: 'ACTIVE', searched: true } } }]);
    await flag(false);
    expect(await answer(tell(token, { people: 1, filters: {} }))).toBe('403 NOT_SWITCHED_ON');
    await flag(true);
  });

  it('adds 500 people in one go, well within the time a page waits', async () => {
    if (!E2E_DB_ENABLED) return;
    const before = await people();
    const file = xlsx(...Array.from({ length: 500 }, (_, at) => row(`Person ${at}`, { Manager: at === 499 ? '' : 'Person 499', 'ESI number': String(3_100_000_000 + at), Department: `Team ${at % 20}` })));
    const checked = await check(file);
    expect(checked).toMatchObject({ people: 500, errors: 0 });
    expect(checked.newDepartments).toHaveLength(20);
    const started = Date.now();
    const add = (path: string, name: string) => answer(request(app.getHttpServer()).post(`/api/v1${path}`).set('Authorization', `Bearer ${owner.token}`).send({ name }));
    const [saving, ...others] = await Promise.all([save(file, checked.checked).then((sent) => ({ sent, seconds: (Date.now() - started) / 1000 })), add('/employees', 'Form One'), add('/employees', 'Form Two'), add('/employees/departments', 'At the same time')]);
    const { sent: { status, body }, seconds } = saving;
    expect(status).toBe(200);
    expect(unwrap(body)).toMatchObject({ people: 500, departments: 20 });
    // Whoever adds somebody with the form meanwhile gets a number too.
    expect(others).toEqual(['201', '201', '201']);
    expect(await people()).toBe(before + 502);
    expect(new Set((await prisma.employee.findMany({ where: { companyId: owner.companyId }, select: { employeeCode: true } })).map(({ employeeCode }) => employeeCode)).size).toBe(before + 502);
    console.log(`500 people in ${seconds.toFixed(1)} s`);
    expect(seconds).toBeLessThan(20);
  });
});
