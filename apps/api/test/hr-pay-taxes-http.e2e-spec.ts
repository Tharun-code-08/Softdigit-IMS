import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import request = require('supertest');
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { todayDateString, unwrap } from './helpers/e2e-http';
import { openHr } from './helpers/open-hr';
import { payReady, setCovers, startedFrom } from './helpers/pay-ready';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Json = Record<string, any>;
type Method = 'get' | 'post' | 'patch' | 'delete';

/** Professional tax over real HTTP, with every guard of the server. The rules: hr-pay-taxes.e2e-spec.ts. */
describe('professional tax over HTTP (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let flags: FeatureFlagsService;
  let owner: WorkflowContext;
  /** Works for HR beside a role that is kept to one shop. */
  let hr: string;
  let asha: Json;
  const month = todayDateString().slice(0, 7);
  const saved = process.env.MFA_REQUIRED_ROLES;
  jest.setTimeout(180_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.MFA_REQUIRED_ROLES = '';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    flags = app.get(FeatureFlagsService, { strict: false });
  });
  beforeEach(async () => {
    if (!E2E_DB_ENABLED) return;
    owner = await seedWorkflowMasterData(app);
    await openHr(prisma, owner.user.id);
    hr = await login(RoleName.SALES, { isHr: true });
    const { basic } = await payReady(prisma, flags, { ...owner, userId: owner.user.id });
    await startedFrom(prisma, owner.companyId, month);
    asha = await prisma.employee.create({ data: { companyId: owner.companyId, employeeCode: 'S-1', name: 'Asha', shopId: owner.shopId, joiningDate: new Date('2025-01-01') } });
    const before = { firstMonth: new Date(`${month}-01`), pay: 0, payWithoutBonus: 0, incomeTax: 0, lastYearPay: 114_000, ptFirstHalf: 0, ptSecondHalf: 0, version: 1, changedById: owner.user.id, changedAt: new Date() };
    await prisma.hrOpeningTotals.create({ data: { ...before, companyId: owner.companyId, employeeId: asha.id } });
    await setCovers(prisma, { companyId: owner.companyId, userId: owner.user.id, employeeId: asha.id }, month, { pf: 'PF_AND_PENSION', esi: 'IN' });
    await call(owner.token, 'post', `/payroll/employees/${asha.id}/structure`, 201, { componentId: basic.id, amount: 9_500, effectiveFrom: '2026-01-01', reason: 'New contract' });
  });
  afterAll(async () => {
    if (saved === undefined) delete process.env.MFA_REQUIRED_ROLES;
    else process.env.MFA_REQUIRED_ROLES = saved;
    if (app) await app.close();
  });

  async function login(role: RoleName, marks: Json = {}): Promise<string> {
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
    const { id } = await prisma.user.create({ data: { name: `The ${role}`, email: `ptx-${randomUUID().slice(0, 8)}@e2e.local`, passwordHash: 'x', roleId, shopId: owner.shopId } });
    await prisma.companyMembership.update({ where: { userId_companyId: { userId: id, companyId: owner.companyId } }, data: marks });
    const { accessToken } = await app.get(AuthService, { strict: false }).issueSessionForUser(id);
    await openHr(prisma, id);
    return accessToken;
  }
  async function call(token: string, method: Method, path: string, status: number, body?: Json) {
    const sent = request(app.getHttpServer())[method](`/api/v1${path}`).set('Authorization', `Bearer ${token}`);
    const res = await (body ? sent.send(body) : sent);
    expect({ path, status: res.status, body: res.body }).toMatchObject({ path, status });
    return status < 400 ? unwrap<any>(res.body) : res.body.error;
  }
  /** The half-year that waits for a yes. */
  const open = async (token = hr) => (await call(token, 'get', `/payroll/employees/${asha.id}/pay`, 200)).tax.halfYears.find((one: Json) => one.open === 'CONFIRM');

  it('HR confirms it for one person, and a refusal names the field', async () => {
    if (!E2E_DB_ENABLED) return;
    const path = `/payroll/employees/${asha.id}/pt`;
    const { halfYear, proposal } = await open();
    expect(proposal).toBe(930);
    const sent = { halfYear, amount: proposal, notBefore: null, reason: null, version: 0 };
    for (const [more, field] of [[{ amount: 900 }, 'amount'], [{ amount: null }, 'amount'], [{ amount: 425 }, 'reason'], [{ halfYear: '2020-10-01' }, 'halfYear'], [{ notBefore: '2020-01' }, 'notBefore'], [{ extra: 1 }, 'extra']] as const) {
      expect([field, await call(hr, 'post', path, 400, { ...sent, ...more })]).toMatchObject([field, { details: { field } }]);
    }
    const saved = await call(hr, 'post', path, 200, sent);
    expect(saved).toMatchObject({ version: 1 });
    expect(saved.tax.halfYears.find((one: Json) => one.halfYear === halfYear)).toMatchObject({ amount: 930, chosen: true, by: 'The SALES' });
    expect(await call(owner.token, 'post', path, 409, { ...sent, amount: 0, reason: 'x' })).toMatchObject({ code: 'CHANGED_MEANWHILE' });
  });

  it('HR accepts it from the list, and an older page that sends no tax is not refused', async () => {
    if (!E2E_DB_ENABLED) return;
    // The list names it only from the month before the one that takes it on, so the half-year is that of the page.
    const { halfYear, proposal: amount } = await open();
    expect((await call(hr, 'get', '/payroll/covers', 200)).people).toMatchObject([{ employee: { id: asha.id }, version: 0 }]);
    const one = { employeeId: asha.id, version: 0, pf: null, esi: null };
    expect(await call(hr, 'post', '/payroll/covers/accept', 200, { people: [one] })).toEqual({ saved: 0, left: [] });
    expect(await call(hr, 'post', '/payroll/covers/accept', 200, { people: [{ ...one, tax: { halfYear, amount } }] })).toEqual({ saved: 1, left: [] });
    // Of this half-year alone: in some months another one waits as well.
    const { tax } = await call(hr, 'get', `/payroll/employees/${asha.id}/pay`, 200);
    expect(tax.halfYears.find((one: Json) => one.halfYear === halfYear)).toMatchObject({ amount: 930, chosen: true });
  });

  it('others who see salaries are told nothing of it, and decide nothing', async () => {
    if (!E2E_DB_ENABLED) return;
    const { halfYear } = await open();
    for (const token of [await login(RoleName.ACCOUNTANT), await login(RoleName.ADMIN, { seesPay: true })]) {
      expect((await call(token, 'get', `/payroll/employees/${asha.id}/pay`, 200)).tax).toBeNull();
      expect(await call(token, 'get', '/payroll/covers', 200)).toMatchObject({ open: 0, people: [{ tax: null }] });
      await call(token, 'post', `/payroll/employees/${asha.id}/pt`, 403, { halfYear, amount: 930, notBefore: null, reason: null, version: 0 });
    }
  });
});
