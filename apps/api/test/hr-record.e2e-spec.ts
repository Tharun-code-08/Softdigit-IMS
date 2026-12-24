import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import request = require('supertest');
import { HrOffice } from '../src/common/auth/hr-office.service';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { EmployeeSecretsBackfillService } from '../src/modules/employees/employee-secrets-backfill.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { unwrap } from './helpers/e2e-http';
import { openHr } from './helpers/open-hr';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Json = Record<string, any>;
type Method = 'get' | 'post' | 'patch' | 'put';
const [PAN, UAN, ESI, AADHAAR] = ['ABCDE1234F', '100904319456', '3112345678', '234112349012'];

/** The facts of a person that the registers need, and the numbers of theirs that stay sealed, over HTTP on a real database. */
describe('HR: the rest of the record of a person (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let owner: WorkflowContext;
  const env = { MFA_REQUIRED_ROLES: '', SECRET_VAULT_KEYS: `hr1:${Buffer.alloc(32, 1).toString('base64')}`, SECRET_VAULT_ACTIVE_KEY: 'hr1' };
  const saved = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  jest.setTimeout(180_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    Object.assign(process.env, env);
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });
  beforeEach(async () => {
    if (!E2E_DB_ENABLED) return;
    owner = await company();
  });
  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (app) await app.close();
  });

  async function company(isOn = true) {
    const { user, ...more } = await seedWorkflowMasterData(app);
    await openHr(prisma, user.id);
    await flag('hr-people', isOn, more.companyId);
    return { user, ...more };
  }
  const flag = (name: 'hr-office' | 'hr-people', on: boolean, companyId = owner.companyId) => app.get(FeatureFlagsService, { strict: false }).setEnabled(companyId, name, on);
  async function call(token: string, method: Method, path: string, status: number, body?: Json) {
    const sent = request(app.getHttpServer())[method](`/api/v1${path}`).set('Authorization', `Bearer ${token}`);
    const res = await (body ? sent.send(body) : sent);
    expect({ path, status: res.status, body: res.body }).toMatchObject({ path, status });
    return status < 400 ? unwrap<any>(res.body) : res.body.error;
  }
  const asOwner = (method: Method, path: string, status: number, body?: Json) => call(owner.token, method, path, status, body);
  /** Somebody else of the company with an open HR door: their token and the id of their login. */
  async function login(role: RoleName, marks: Json = {}) {
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
    const { id } = await prisma.user.create({ data: { name: `The ${role}`, email: `record-${randomUUID().slice(0, 8)}@e2e.local`, passwordHash: 'x', roleId, shopId: owner.shopId } });
    await prisma.companyMembership.update({ where: { userId_companyId: { userId: id, companyId: owner.companyId } }, data: marks });
    const { accessToken } = await app.get(AuthService, { strict: false }).issueSessionForUser(id);
    await openHr(prisma, id);
    return { id, token: accessToken as string };
  }
  const hire = (more: Json = {}) => asOwner('post', '/employees', 201, { name: 'Asha', employeeCode: `R-${randomUUID().slice(0, 8)}`, ...more });
  const change = (person: Json, status: number, body: Json, token = owner.token) => call(token, 'patch', `/employees/${person.id}`, status, body);
  const shorten = (person: Json, status = 200, token = owner.token) => call(token, 'post', `/employees/${person.id}/aadhaar/keep-last-four`, status);
  const read = (person: Json, token = owner.token) => call(token, 'get', `/employees/${person.id}`, 200);
  /** An ID that was saved before the newer parts of HR were switched on. */
  async function hiredBefore(idProofType: string, idProofNumber: string, more: Json = {}) {
    await flag('hr-people', false);
    const person = await hire({ idProofType, idProofNumber, ...more });
    await flag('hr-people', true);
    return person;
  }
  const historyOf = async ({ id }: Json) => (await prisma.hrHistory.findMany({ where: { employeeId: id }, orderBy: { createdAt: 'asc' } })).map(({ action, changes }) => ({ action, changes }));
  const kept = async ({ id }: Json) => JSON.stringify([await historyOf({ id }), await prisma.employee.findUniqueOrThrow({ where: { id }, include: { secrets: true } }), await prisma.auditLog.findMany({ where: { entityId: id } })]);

  describe('while the newer parts of HR are switched off for the company', () => {
    beforeEach(async () => {
      if (E2E_DB_ENABLED) await flag('hr-people', false);
    });

    it('everything goes on as before, and none of the new fields is saved', async () => {
      if (!E2E_DB_ENABLED) return;
      const person = await hire({ gender: 'woman', idProofType: 'Aadhaar', idProofNumber: '2341 1234 9012', panNumber: '', fatherOrHusbandName: null });
      expect(person).toMatchObject({ gender: 'woman', idProofNumber: '•••• 9012', panNumber: null, version: 1 });
      for (const field of [{ panNumber: PAN }, { uanNumber: UAN }, { esiNumber: ESI }, { aadhaarLast4: '9012' }, { fatherOrHusbandName: 'Ravi', fatherOrHusband: 'FATHER' }]) {
        expect(await change(person, 403, field)).toMatchObject({ code: 'NOT_SWITCHED_ON' });
        expect(await asOwner('post', '/employees', 403, { name: 'Bala', ...field })).toMatchObject({ code: 'NOT_SWITCHED_ON' });
      }
      expect(await prisma.employeeSecret.findMany({ where: { employeeId: person.id }, select: { kind: true } })).toEqual([{ kind: 'ID_PROOF' }]);
      // An older version is not refused either.
      expect(await change(person, 200, { gender: 'lady', version: 7 })).toMatchObject({ gender: 'lady', version: 2 });
      await shorten(person, 403);
    });
  });

  describe('numbers', () => {
    it('are sealed, shown by their end, and shown whole only on request', async () => {
      if (!E2E_DB_ENABLED) return;
      const person = await hire({ panNumber: ' abcde1234f', uanNumber: '1009 0431 9456', esiNumber: ESI, aadhaarLast4: '9012' });
      const shown = { panNumber: '•••• 234F', uanNumber: '•••• 9456', esiNumber: '•••• 5678', aadhaarLast4: '9012', idProofNumber: null };
      expect(person).toMatchObject(shown);
      expect(await read(person)).toMatchObject(shown);
      for (const [field, value] of Object.entries({ panNumber: PAN, uanNumber: UAN, esiNumber: ESI })) expect(await asOwner('post', `/employees/${person.id}/reveal`, 201, { field })).toEqual({ value });
      // Shown already.
      await asOwner('post', `/employees/${person.id}/reveal`, 400, { field: 'aadhaarLast4' });
      expect(await asOwner('post', `/employees/${(await hire()).id}/reveal`, 404, { field: 'panNumber' })).toMatchObject({ message: 'No PAN is saved for this employee' });

      await change(person, 200, { panNumber: 'PQRSX9876Z', esiNumber: null, aadhaarLast4: '9012' });
      expect(await read(person)).toMatchObject({ panNumber: '•••• 876Z', esiNumber: null });
      expect((await historyOf(person)).at(-1)).toEqual({ action: 'EMPLOYEE_CHANGED', changes: [{ field: 'panNumber', from: '•••• 234F', to: '•••• 876Z' }, { field: 'esiNumber', from: '•••• 5678', to: null }] });
      expect(await kept(person)).not.toMatch(new RegExp([PAN, 'PQRSX9876Z', UAN, ESI].join('|')));
    });

    it('need their usual form, and the refusal names the field', async () => {
      if (!E2E_DB_ENABLED) return;
      const person = await hire({ panNumber: PAN });
      for (const [field, values, message] of [
        ['panNumber', ['ABCD1234F', 'ABCDE12345', 'ABCDE1234FG', '•••• 234F'], 'A PAN has 5 letters, 4 digits and 1 letter, such as ABCDE1234F.'],
        ['uanNumber', ['10090431945', '1009043194567', '10090431945A'], 'A PF number (UAN) has 12 digits.'],
        ['esiNumber', ['311234567', '31123456789'], 'An ESI number has 10 digits.'],
        ['aadhaarLast4', [AADHAAR, '901', '90l2'], 'Type only the last four digits.'],
      ] as const) for (const value of values) expect(await change(person, 400, { [field]: value })).toMatchObject({ message, details: { field } });
      expect(await read(person)).toMatchObject({ panNumber: '•••• 234F', uanNumber: null, version: 1 });
    });

    it('a whole Aadhaar number is refused as another ID, whatever it is called and however it is written', async () => {
      if (!E2E_DB_ENABLED) return;
      const person = await hire();
      for (const idProofNumber of [AADHAAR, '2341 1234 9012', '2341-1234-9012', '2341/1234.9012']) {
        const refusal = { code: 'AADHAAR_ONLY_LAST_FOUR', details: { field: 'idProofNumber' } };
        expect(await change(person, 400, { idProofType: 'Voter ID', idProofNumber })).toMatchObject(refusal);
        expect(await asOwner('post', '/employees', 400, { name: 'Bala', idProofNumber })).toMatchObject(refusal);
      }
      for (const idProofNumber of ['TN0120230001234', '2341123490123', 'ABC1234567']) await change(person, 200, { idProofType: 'Driving licence', idProofNumber });
      expect(await read(person)).toMatchObject({ idProofNumber: '•••• 4567', hasFullAadhaar: false });
    });

    it('nobody sees or sends them without the right, and nobody of another company at all', async () => {
      if (!E2E_DB_ENABLED) return;
      const person = await hire({ panNumber: PAN, aadhaarLast4: '9012', idProofNumber: 'ABC1234567' });
      const { token } = await login(RoleName.ADMIN);
      const seen = await read(person, token);
      for (const field of ['panNumber', 'uanNumber', 'esiNumber', 'aadhaarLast4', 'idProofNumber', 'hasFullAadhaar']) expect(seen).not.toHaveProperty(field);
      for (const field of [{ panNumber: 'PQRSX9876Z' }, { aadhaarLast4: null }, { uanNumber: UAN }]) await change(person, 403, field, token);
      await call(token, 'post', `/employees/${person.id}/reveal`, 403, { field: 'panNumber' });
      await shorten(person, 403, token);
      // The empty fields of the form do not stop them from adding somebody.
      await call(token, 'post', '/employees', 201, { name: 'Bala', panNumber: null, uanNumber: '', esiNumber: null, aadhaarLast4: null });

      const other = await company();
      await call(other.token, 'get', `/employees/${person.id}`, 404);
      await change(person, 404, { panNumber: 'PQRSX9876Z' }, other.token);
      expect(await shorten(person, 404, other.token)).toMatchObject({ code: 'NOT_FOUND' });
      expect(await read(person)).toMatchObject({ panNumber: '•••• 234F' });
    });

    it('of a hidden person only the Owner sees them, and HR does not change their own', async () => {
      if (!E2E_DB_ENABLED) return;
      await flag('hr-office', true);
      const hr = await login(RoleName.SALES, { isHr: true });
      const [hidden, own] = [await hiredBefore('Aadhaar', AADHAAR), await hiredBefore('Aadhaar', AADHAAR, { userId: hr.id })];
      await asOwner('put', `/employees/${hidden.id}/pay-hidden`, 200, { hidden: true });
      const seen = await read(hidden, hr.token);
      for (const field of ['panNumber', 'aadhaarLast4', 'idProofNumber', 'hasFullAadhaar']) expect(seen).not.toHaveProperty(field);
      expect(await change(hidden, 403, { panNumber: PAN }, hr.token)).toMatchObject({ code: 'PAY_HIDDEN' });
      expect(await shorten(hidden, 403, hr.token)).toMatchObject({ code: 'PAY_HIDDEN' });
      expect(await read(own, hr.token)).toMatchObject({ hasFullAadhaar: true });
      expect(await change(own, 403, { panNumber: PAN }, hr.token)).toMatchObject({ code: 'OWN_RECORD' });
      expect(await shorten(own, 403, hr.token)).toMatchObject({ code: 'OWN_RECORD' });
      for (const person of [hidden, own]) expect(await shorten(person)).toMatchObject({ aadhaarLast4: '9012' });
    });
  });

  describe('a whole Aadhaar number from before', () => {
    it('stays until HR keeps only its last four digits, which cannot be undone', async () => {
      if (!E2E_DB_ENABLED) return;
      const person = await hiredBefore('AADHAAR', '2341 1234 9012');
      expect(await read(person)).toMatchObject({ idProofType: 'AADHAAR', idProofNumber: '•••• 9012', hasFullAadhaar: true, aadhaarLast4: null });
      // Other fields are still changed with it there.
      await change(person, 200, { designation: 'Lead' });

      const after = { idProofType: null, idProofNumber: null, aadhaarLast4: '9012', version: 3 };
      expect(await shorten(person)).toMatchObject(after);
      expect(await shorten(person)).toMatchObject(after);
      expect((await historyOf(person)).slice(2)).toEqual([{ action: 'EMPLOYEE_CHANGED', changes: [{ field: 'aadhaarLast4', from: null, to: '9012' }, { field: 'idProofType', from: 'AADHAAR', to: null }, { field: 'idProofNumber', from: '•••• 9012', to: null }] }]);
      expect(await prisma.employeeSecret.findMany({ where: { employeeId: person.id }, select: { kind: true, hint: true } })).toEqual([{ kind: 'AADHAAR_LAST4', hint: '9012' }]);
      expect(await kept(person)).not.toMatch(/23411234/);
      await asOwner('post', `/employees/${person.id}/reveal`, 404, { field: 'idProofNumber' });
    });

    it('another ID stays as it is', async () => {
      if (!E2E_DB_ENABLED) return;
      const person = await hire({ idProofType: 'Passport', idProofNumber: 'M1234567' });
      expect(await shorten(person)).toMatchObject({ idProofType: 'Passport', idProofNumber: '•••• 4567', aadhaarLast4: null, version: 1, hasFullAadhaar: false });
      expect(await historyOf(person)).toHaveLength(1);
    });
  });

  it('a PAN that was saved as another ID goes into its own field by itself, and nothing else does', async () => {
    if (!E2E_DB_ENABLED) return;
    const people: Record<string, Json> = {};
    await flag('hr-people', false);
    for (const [name, type, number] of [['a', 'PAN', 'abcde1234f'], ['b', 'pan card', PAN], ['c', 'PAN', 'M1234567'], ['d', 'Passport', PAN], ['e', 'Pan', PAN]]) people[name] = await hire({ idProofType: type, idProofNumber: number });
    const job = new EmployeeSecretsBackfillService(prisma, app.get(HrOffice, { strict: false }));
    await job.movePans();
    // No server from before could read them.
    for (const person of Object.values(people)) expect(await read(person)).toMatchObject({ panNumber: null });

    await flag('hr-people', true);
    await change(people.e, 200, { panNumber: 'PQRSX9876Z' });
    // Two servers that start at the same moment.
    await Promise.all([job.movePans(), job.movePans()]);
    await job.movePans();
    for (const name of ['a', 'b']) {
      expect(await read(people[name])).toMatchObject({ panNumber: '•••• 234F', idProofType: null, idProofNumber: null, version: 2 });
      expect(await asOwner('post', `/employees/${people[name].id}/reveal`, 201, { field: 'panNumber' })).toEqual({ value: PAN });
    }
    // Typed before the move, for the number as it was.
    expect(await change(people.a, 409, { version: 1, idProofNumber: 'PQRSX9876Z' })).toMatchObject({ code: 'CHANGED_MEANWHILE' });
    expect(await read(people.c)).toMatchObject({ panNumber: null, idProofType: 'PAN', idProofNumber: '•••• 4567' });
    expect(await read(people.d)).toMatchObject({ panNumber: null, idProofType: 'Passport', idProofNumber: '•••• 234F' });
    expect(await read(people.e)).toMatchObject({ panNumber: '•••• 876Z', idProofType: 'Pan', idProofNumber: '•••• 234F' });
  });

  describe("the father's or husband's name, and the gender", () => {
    it('the name comes with whose it is, or neither', async () => {
      if (!E2E_DB_ENABLED) return;
      const person = await hire({ fatherOrHusbandName: ' Ravi Kumar ', fatherOrHusband: 'FATHER' });
      expect(person).toMatchObject({ fatherOrHusbandName: 'Ravi Kumar', fatherOrHusband: 'FATHER' });
      const refusal = (field: string) => ({ code: 'RELATIVE_NOT_WHOLE', details: { field } });
      expect(await change(person, 400, { fatherOrHusband: null })).toMatchObject(refusal('fatherOrHusband'));
      expect(await change(person, 400, { fatherOrHusbandName: ' ' })).toMatchObject(refusal('fatherOrHusbandName'));
      expect(await asOwner('post', '/employees', 400, { name: 'Bala', fatherOrHusbandName: 'Ravi' })).toMatchObject(refusal('fatherOrHusband'));
      await change(person, 400, { fatherOrHusband: 'MOTHER' });
      await change(person, 400, { fatherOrHusbandName: 'x'.repeat(151) });

      await change(person, 200, { fatherOrHusbandName: 'Kumar', fatherOrHusband: 'HUSBAND' });
      expect(await change(person, 200, { fatherOrHusbandName: null, fatherOrHusband: null })).toMatchObject({ fatherOrHusbandName: null, fatherOrHusband: null, version: 3 });
      expect((await historyOf(person)).slice(1).map(({ changes }) => changes)).toEqual([
        [{ field: 'fatherOrHusbandName', from: 'Ravi Kumar', to: 'Kumar' }, { field: 'fatherOrHusband', from: 'FATHER', to: 'HUSBAND' }],
        [{ field: 'fatherOrHusbandName', from: 'Kumar', to: null }, { field: 'fatherOrHusband', from: 'HUSBAND', to: null }],
      ]);
      // Open like the address, so also in the history of somebody without the right to private data.
      const { token } = await login(RoleName.ADMIN);
      const lines = await call(token, 'get', `/hr-history?employeeId=${person.id}`, 200);
      expect(JSON.stringify(lines)).toContain('Ravi Kumar');
    });

    it('the gender is one of three; an older text stays until somebody changes it', async () => {
      if (!E2E_DB_ENABLED) return;
      const person = await hiredBefore('Passport', 'M1234567', { gender: 'female' });
      await change(person, 200, { gender: 'female', designation: 'Lead' });
      expect(await change(person, 400, { gender: 'F' })).toMatchObject({ code: 'GENDER_NOT_LISTED', details: { field: 'gender' } });
      expect(await change(person, 200, { gender: 'Female' })).toMatchObject({ gender: 'Female' });
      await change(person, 400, { gender: 'female' });
      expect(await change(person, 200, { gender: null })).toMatchObject({ gender: null });
      await asOwner('post', '/employees', 400, { name: 'Bala', gender: 'male' });
      for (const gender of ['Female', 'Male', 'Other']) expect(await hire({ gender })).toMatchObject({ gender });
    });
  });

  it('somebody else was faster: the second save is refused and names them, and nothing changed counts as nothing', async () => {
    if (!E2E_DB_ENABLED) return;
    const [person, hr] = [await hire(), await login(RoleName.ADMIN)];
    expect(await read(person)).toMatchObject({ version: 1 });
    expect(await change(person, 200, { version: 1, notes: 'One' }, hr.token)).toMatchObject({ version: 2 });
    expect(await change(person, 409, { version: 1, notes: 'Two' })).toMatchObject({ code: 'CHANGED_MEANWHILE', details: { by: 'The ADMIN', at: expect.any(String) } });
    // The same again, and numbers taken away where there is none.
    expect(await change(person, 200, { version: 2, notes: 'One' })).toMatchObject({ version: 2, notes: 'One' });
    expect(await change(person, 200, { version: 2, panNumber: '', uanNumber: null, esiNumber: null, idProofNumber: null, bankAccountNumber: null, aadhaarLast4: null })).toMatchObject({ version: 2 });
    expect(await historyOf(person)).toHaveLength(2);
    // What the clock changed later is not what stands in the way.
    await prisma.hrHistory.create({ data: { companyId: owner.companyId, employeeId: person.id, actorId: owner.user.id, action: 'EMPLOYEE_CHANGED', changes: [{ field: 'status', from: 'ACTIVE', to: 'EXITED' }], reason: 'By the system: last day was 1 July 2027', createdAt: new Date(Date.now() + 60_000) } });
    expect(await change(person, 409, { version: 1, notes: 'Two' })).toMatchObject({ details: { by: 'The ADMIN' } });
    // An older form sends no version.
    expect(await change(person, 200, { notes: 'Three' })).toMatchObject({ version: 3 });
    for (const version of [0, 1.5, 'x']) await change(person, 400, { version, notes: 'x' });
    // At the same moment only one of them is first.
    const sent = await Promise.all(['Four', 'Five', 'Six'].map((notes) => request(app.getHttpServer()).patch(`/api/v1/employees/${person.id}`).set('Authorization', `Bearer ${owner.token}`).send({ version: 3, notes })));
    expect(sent.map(({ status }) => status).sort()).toEqual([200, 409, 409]);
  });
});
