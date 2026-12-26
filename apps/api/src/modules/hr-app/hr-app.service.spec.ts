import type { RequestUser } from '../../common/types/request-user';
import { HrAppService } from './hr-app.service';

const HR_APP = { 'x-client': 'hr-app', 'x-device-id': 'device-hr-app-1', 'x-app-version': '1.0.0' };
/** The last working day is 10 February 2027 in India, so the work ends with its midnight. */
const ENDS = { workEndedAt: new Date('2027-02-10T18:30:00Z'), sendsUntil: new Date('2027-02-12T18:30:00Z') };

/** Whether the app shows payslips, with everything around it made up. */
async function answer({ ends = {}, isOn = true, firstMonth = '2027-01-01' }: { ends?: Partial<typeof ENDS>; isOn?: boolean; firstMonth?: string | null } = {}) {
  const employee = { id: 'e1', employeeCode: 'E-1', name: 'Asha', designation: null, joiningDate: null, exitDate: null, status: 'ACTIVE', isActive: true, department: null, shop: null };
  const prisma = {
    employee: { findFirst: async () => employee, count: async () => 0 },
    user: { findUniqueOrThrow: async () => ({ name: 'Asha', phoneE164: null, memberships: [] }) },
    tenantRegionalSettings: { findUnique: async () => ({ timeZone: 'Asia/Kolkata' }) },
    hrPayroll: { findUnique: async () => ({ firstMonth: firstMonth && new Date(firstMonth) }) },
  };
  const service = new HrAppService(
    prisma as never, { get: () => undefined } as never, { invitationsFor: async () => [] } as never, { seen: async () => 'APPROVED' } as never,
    { isEnabled: async (_: string, feature: string) => isOn && feature === 'hr-payroll' } as never, { onStart: async () => null } as never,
  );
  const user = { id: 'u1', companyId: 'c1', role: 'STAFF', appDeviceId: HR_APP['x-device-id'], ...ends } as unknown as RequestUser;
  const { access, parts } = await service.start(user, HR_APP);
  return [access.state, parts.payslips];
}

describe('payslips in the start call of the HR app', () => {
  const at = (instant: string) => jest.useFakeTimers({ now: new Date(instant) });
  afterEach(() => jest.useRealTimers());

  it('show on the last working day until its end, and not on the day after', async () => {
    at('2027-02-10T18:29:00Z');
    expect(await answer({ ends: ENDS })).toEqual(['OPEN', true]);
    at('2027-02-10T18:30:00Z');
    expect(await answer({ ends: ENDS })).toEqual(['ENDED', false]);
    at('2027-02-11T06:00:00Z');
    expect(await answer({ ends: ENDS })).toEqual(['ENDED', false]);
  });

  it('show from the first month of the new payroll on, while it is switched on', async () => {
    at('2027-02-10T06:00:00Z');
    expect(await answer()).toEqual(['OPEN', true]);
    for (const other of [{ isOn: false }, { firstMonth: null }, { firstMonth: '2027-03-01' }]) expect([other, await answer(other)]).toEqual([other, ['OPEN', false]]);
  });
});
