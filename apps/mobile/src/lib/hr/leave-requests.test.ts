import { describe, expect, it } from 'vitest';
import type { HrRequest } from './answer-request';
import { hrKeys } from './hr-keys';
import {
  addDaysRequest, addTypeRequest, cancelLeaveRequest, cancelPermissionRequest, changeLeaveRequest, changePermissionRequest, confirmYearRequest, LEAVE_CHANGES, PERMISSION_CHANGES, recordManyRequest, recordPermissionRequest, setOpeningRequest, setRulesRequest, takeBackRulesRequest, takeOutRequest,
  updateTypeRequest,
} from './leave-requests';
import { EARNED, leaveType } from './leave-type-fixtures';

/** As it goes over the line: what is undefined is left out. */
const sent = ({ method, path, body }: HrRequest) => JSON.parse(JSON.stringify([`${method ?? 'POST'} ${path}`, body ?? null]));
const LEAVE = { id: 'l1', version: 3, name: 'Asha Rao' };

describe('leave', () => {
  const entry = { employeeIds: ['e1', 'e2'], typeId: 'casual', from: '2027-01-04', to: '2027-01-05', part: 'WHOLE', as: 'FILED' } as const;
  it('of many people is asked about first, and then recorded once', () => {
    const asked = { ...entry, employeeIds: [...entry.employeeIds] };
    expect(sent(recordManyRequest(asked))).toEqual(['POST /hr-leave/requests', { ...asked, preview: true }]);
    expect(sent(recordManyRequest(asked, { key: 'k1', reason: 'Shop trip' }))).toEqual(['POST /hr-leave/requests', { ...asked, key: 'k1', reason: 'Shop trip', preview: false }]);
    expect([recordManyRequest(asked).preview, recordManyRequest(asked, { key: 'k1', reason: 'x' }).preview]).toEqual([true, undefined]);
    expect(recordManyRequest(asked).timeoutMs).toBeGreaterThan(60_000);
  });

  it('gets new dates with the version that was on screen, and nothing else of it', () => {
    const period = { from: '2027-01-04', to: '2027-01-04', part: 'FIRST', days: 1 } as const;
    expect(sent(changeLeaveRequest(LEAVE, period))).toEqual(['POST /hr-leave/requests/l1/change', { version: 3, from: '2027-01-04', to: '2027-01-04', part: 'FIRST', preview: true }]);
    expect(changeLeaveRequest(LEAVE, period).preview).toBe(true);
    const save = changeLeaveRequest(LEAVE, period, 'Came back early');
    expect(sent(save)).toEqual(['POST /hr-leave/requests/l1/change', { version: 3, from: '2027-01-04', to: '2027-01-04', part: 'FIRST', reason: 'Came back early', preview: false }]);
    expect(save.preview).toBeUndefined();
  });

  it('loses single days, or all of them', () => {
    expect(sent(takeOutRequest(LEAVE, ['2027-01-05'], 'Came to work'))).toEqual(['POST /hr-leave/requests/l1/take-out', { version: 3, dates: ['2027-01-05'], reason: 'Came to work' }]);
    expect(sent(cancelLeaveRequest(LEAVE, 'Not needed'))).toEqual(['POST /hr-leave/requests/l1/cancel', { version: 3, reason: 'Not needed' }]);
  });
});

it('the first leave closes two settings, so they are read again after leave and after permission', () => {
  for (const changes of [LEAVE_CHANGES, PERMISSION_CHANGES]) expect(changes).toContainEqual(hrKeys.settings);
});

it('a balance changes by a line, or by the opening balance with the numbers that were on screen', () => {
  const line = { typeId: 'casual', days: -1, day: '2027-01-15', reason: 'Entered twice' };
  expect(sent(addDaysRequest('e1', line, 'k1'))).toEqual(['POST /hr-leave/balances/e1/lines', { ...line, key: 'k1' }]);
  expect(sent(setOpeningRequest('e1', [{ typeId: 'casual', days: 8, was: null }]))).toEqual(['PUT /hr-leave/opening/e1', { days: [{ typeId: 'casual', days: 8, was: null }] }]);
});

describe('a leave type', () => {
  const TYPE = leaveType({ id: 'casual', version: 4 });
  const rules = { ...EARNED, validFrom: '2027-04-01' };
  it('is added once, with its rules from a day on', () => {
    const type = { kind: 'OTHER', name: 'Marriage leave', shortName: 'Marriage', ...rules } as const;
    expect(sent(addTypeRequest(type, 'k1'))).toEqual(['POST /hr-leave/types', { ...type, key: 'k1' }]);
  });

  it('changes with the version that was on screen, and nothing else of it', () => {
    expect(sent(updateTypeRequest(TYPE, { name: 'Personal leave', shortName: 'CL' }))).toEqual(['PATCH /hr-leave/types/casual', { version: 4, name: 'Personal leave', shortName: 'CL' }]);
    expect(sent(updateTypeRequest(TYPE, { archived: false }))).toEqual(['PATCH /hr-leave/types/casual', { version: 4, archived: false }]);
    expect(sent(setRulesRequest(TYPE, rules))).toEqual(['POST /hr-leave/types/casual/versions', { version: 4, ...rules }]);
    const back = takeBackRulesRequest(TYPE, 'v2');
    expect([...sent(back), back.params]).toEqual(['DELETE /hr-leave/types/casual/versions/v2', null, { version: 4 }]);
  });
});

it('a leave year is confirmed once, with the numbers that were on screen and those that HR changed', () => {
  const body = { key: 'k1', checked: 'a'.repeat(64), changes: [{ employeeId: 'e1', typeId: 'earned', carriedOver: 48, reason: 'Leave was rejected' }] };
  expect(sent(confirmYearRequest(2026, body))).toEqual(['POST /hr-leave/years/2026/confirm', body]);
});

describe('permission', () => {
  const times = { date: '2027-01-04', from: '16:00', to: '18:00' };
  it('is asked about without the choice, and recorded with it', () => {
    const entry = { ...times, employeeId: 'e1', as: 'RECORDED' } as const;
    const preview = recordPermissionRequest(entry);
    expect(sent(preview)).toEqual(['POST /hr-permission', { ...entry, preview: true }]);
    expect(preview.preview).toBe(true);
    expect(sent(recordPermissionRequest(entry, { key: 'k1', reason: 'Bank', over: 'HALF_DAY_LEAVE' }))).toEqual(['POST /hr-permission', { ...entry, key: 'k1', reason: 'Bank', over: 'HALF_DAY_LEAVE', preview: false }]);
  });

  it('gets new times, and is cancelled, with the version that was on screen', () => {
    const one = { id: 'm1', version: 2, ...times };
    expect(sent(changePermissionRequest(one, times))).toEqual(['POST /hr-permission/m1/change', { version: 2, ...times, preview: true }]);
    expect(sent(changePermissionRequest(one, times, 'Later'))).toEqual(['POST /hr-permission/m1/change', { version: 2, ...times, reason: 'Later', preview: false }]);
    expect(sent(cancelPermissionRequest(one, 'Stayed'))).toEqual(['POST /hr-permission/m1/cancel', { version: 2, reason: 'Stayed' }]);
  });
});
