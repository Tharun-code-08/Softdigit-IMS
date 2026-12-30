import { generateKeyPairSync } from 'crypto';
import type { RequestUser } from '../../common/types/request-user';
import { HrPushSwitch } from '../hr-messages/hr-push-switch.service';
import { HrAppService } from './hr-app.service';

const HR_APP = { 'x-client': 'hr-app', 'x-device-id': 'device-hr-app-1', 'x-app-version': '1.0.0' };
/** The last working day is 10 February 2027 in India, so the work ends with its midnight. */
const ENDS = { workEndedAt: new Date('2027-02-10T18:30:00Z'), sendsUntil: new Date('2027-02-12T18:30:00Z') };

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
const KEY = JSON.stringify({ project_id: 'hr-test', client_email: 'push@hr-test.example', private_key: privateKey });

type Given = { ends?: Partial<typeof ENDS>; isOn?: boolean; firstMonth?: string | null; feature?: string; key?: string };
/** Which parts the app shows, with everything around it made up. */
async function start({ ends = {}, isOn = true, firstMonth = '2027-01-01', feature: only = 'hr-payroll', key }: Given = {}) {
  const employee = { id: 'e1', employeeCode: 'E-1', name: 'Asha', designation: null, joiningDate: null, exitDate: null, status: 'ACTIVE', isActive: true, department: null, shop: null };
  const prisma = {
    employee: { findFirst: async () => employee, count: async () => 0 },
    user: { findUniqueOrThrow: async () => ({ name: 'Asha', phoneE164: null, memberships: [] }) },
    tenantRegionalSettings: { findUnique: async () => ({ timeZone: 'Asia/Kolkata' }) },
    company: { count: async () => 1 },
    hrPayroll: { findUnique: async () => ({ firstMonth: firstMonth && new Date(firstMonth) }) },
  };
  const flags = { isEnabled: async (_: string, feature: string) => isOn && feature === only } as never;
  const service = new HrAppService(
    prisma as never, { get: () => undefined } as never, { invitationsFor: async () => [] } as never, { seen: async () => 'APPROVED' } as never,
    flags, { onStart: async () => null } as never, new HrPushSwitch(prisma as never, flags, { get: () => key } as never), { of: async () => ({ state: 'ASK', from: '2027-02-01', holds: false }) } as never,
  );
  const user = { id: 'u1', companyId: 'c1', role: 'STAFF', appDeviceId: HR_APP['x-device-id'], ...ends } as unknown as RequestUser;
  return service.start(user, HR_APP);
}
async function answer(given?: Given) {
  const { access, parts } = await start(given);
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

describe('the face check in the start call of the HR app', () => {
  afterEach(() => jest.useRealTimers());

  it('is there only for whoever checks in: here nobody has attendance', async () => {
    jest.useFakeTimers({ now: new Date('2027-02-10T06:00:00Z') });
    expect((await start()).face).toBeNull();
  });
});

describe('pushes in the start call of the HR app', () => {
  const messages = { feature: 'hr-messages', key: KEY };
  const hasPush = async (given: Given) => (await start(given)).parts.push;
  afterEach(() => jest.useRealTimers());

  it('show when the server has a key and the company has its messages switched on', async () => {
    expect(await hasPush(messages)).toBe(true);
    expect(await hasPush({ ...messages, key: undefined })).toBe(false);
    expect(await hasPush({ ...messages, isOn: false })).toBe(false);
  });

  it('do not show after the last working day', async () => {
    jest.useFakeTimers({ now: new Date('2027-02-10T18:29:00Z') });
    expect(await hasPush({ ...messages, ends: ENDS })).toBe(true);
    jest.setSystemTime(new Date('2027-02-10T18:30:00Z'));
    expect(await hasPush({ ...messages, ends: ENDS })).toBe(false);
  });
});
