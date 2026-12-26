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
import { freeFromTax, payReady, setCovers, startedFrom } from './helpers/pay-ready';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Json = Record<string, any>;
type Method = 'get' | 'post' | 'patch' | 'delete';

/** PF, ESI and the typed deductions over real HTTP, with every guard of the server. The rules: hr-pay-statutory.e2e-spec.ts. */
describe('PF, ESI and the deductions of the new payroll over HTTP (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let flags: FeatureFlagsService;
  let owner: WorkflowContext;
  /** Works for HR beside a role that is kept to one shop. */
  let hr: string;
  let asha: Json;
  const month = todayDateString().slice(0, 7);
  const INPUTS = '/payroll/inputs';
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
    await freeFromTax(prisma, owner.companyId, asha.id);
    await setCovers(prisma, { companyId: owner.companyId, userId: owner.user.id, employeeId: asha.id }, month, { pf: 'PF_AND_PENSION', esi: 'IN' });
    await call(owner.token, 'post', `/payroll/employees/${asha.id}/structure`, 201, { componentId: basic.id, amount: 18_000, effectiveFrom: '2026-01-01', reason: 'New contract' });
  });
  afterAll(async () => {
    if (saved === undefined) delete process.env.MFA_REQUIRED_ROLES;
    else process.env.MFA_REQUIRED_ROLES = saved;
    if (app) await app.close();
  });

  async function login(role: RoleName, marks: Json = {}): Promise<string> {
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
    const { id } = await prisma.user.create({ data: { name: `The ${role}`, email: `sta-${randomUUID().slice(0, 8)}@e2e.local`, passwordHash: 'x', roleId, shopId: owner.shopId } });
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
  const typed = (kind: string, more: Json) => ({ employeeId: asha.id, month, kind, reason: 'As told', key: randomUUID(), ...more });

  it('HR types a tax and a court order, and whoever sees pay reads the run with all that the company pays', async () => {
    if (!E2E_DB_ENABLED) return;
    const tax = await call(hr, 'post', INPUTS, 201, typed('INCOME_TAX', { amount: '500' }));
    expect(tax).toMatchObject({ kind: 'INCOME_TAX', amount: '500.00', component: null, missedMonth: null, paidBy: null, consentReference: null });
    await call(hr, 'post', INPUTS, 201, typed('COURT_ORDER', { amount: '2000' }));
    const { id } = await call(hr, 'post', '/payroll/runs', 201, { periodYear: Number(month.slice(0, 4)), periodMonth: Number(month.slice(5)) });
    expect(await call(hr, 'post', `/payroll/runs/${id}/generate`, 201)).toMatchObject({ created: 1, netTotal: '13205.00' });

    const paidOnTop = { pf: '661.00', pension: '1499.00', insurance: '90.00', esi: '585.00', welfareFund: '0.00', missedPf: '0.00' };
    const ofRun = await call(hr, 'get', `/payroll/runs/${id}`, 200);
    expect(ofRun).toMatchObject({ outOfDate: false, employer: { ...paidOnTop, pfAdmin: '500.00', total: '3335.00' }, payslips: [{ net: '13205.00', employer: { ...paidOnTop, total: '2835.00' }, notes: [{ code: 'NO_PAN', link: `/hr/employees/${asha.id}/edit` }] }] });
    expect(ofRun.payslips[0].lines.map(({ kind, amount }: Json) => `${kind} ${amount}`)).toEqual(['BASIC 18000.00', 'PF 2160.00', 'ESI 135.00', 'INCOME_TAX 500.00', 'COURT_ORDER 2000.00']);
    for (const token of [await login(RoleName.ACCOUNTANT), await login(RoleName.ADMIN, { seesPay: true })]) {
      const run = await call(token, 'get', `/payroll/runs/${id}`, 200);
      // Whether a private number is saved is told to nobody but the Owner and HR.
      expect(run).toEqual({ ...ofRun, actions: [], payslips: [{ ...ofRun.payslips[0], notes: [] }] });
      await call(token, 'post', INPUTS, 403, typed('INCOME_TAX', { amount: '1' }));
      await call(token, 'delete', `${INPUTS}/${tax.id}`, 403);
    }
  });

  it('PF of an earlier month needs no amount, and a refusal names the field', async () => {
    if (!E2E_DB_ENABLED) return;
    const missed = { missedMonth: '2026-10', paidBy: 'COMPANY', consentReference: null };
    const wrong = async (more: Json) => (await call(hr, 'post', INPUTS, 400, typed('PF_MISSED', { ...missed, ...more }))).details.field;
    expect(await wrong({ missedMonth: month })).toBe('missedMonth');
    expect(await wrong({ missedMonth: undefined })).toBe('missedMonth');
    expect(await wrong({ paidBy: undefined })).toBe('paidBy');
    expect(await wrong({ paidBy: 'EMPLOYEE' })).toBe('consentReference');
    expect(await wrong({ consentReference: 'PF/12' })).toBe('consentReference');
    expect(await call(hr, 'post', INPUTS, 400, typed('COURT_ORDER', {}))).toMatchObject({ details: { field: 'amount' } });
    expect((await call(hr, 'get', `${INPUTS}?month=${month}`, 200)).people).toMatchObject([{ inputs: [], missedPf: [] }]);
  });

  it('the people whose PF or ESI is open are listed without a month once the payroll has started', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(await call(hr, 'get', '/payroll/covers?show=open', 200)).toMatchObject({ month, open: expect.any(Number) });
  });
});
