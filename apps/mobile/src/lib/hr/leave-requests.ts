import type { HrRequest } from '@/lib/hr/answer-request';
import { recordLeaveRequest, type LeaveEntry } from '@/lib/hr/day-requests';
import { hrKeys } from '@/lib/hr/hr-keys';
import type { LeaveKind, LeavePeriod, LeaveRules, RecordAs } from '@/lib/hr/leave-types';
import type { CarriedOver } from '@/lib/hr/leave-year';
import type { OverChoice, PermissionTimes } from '@/lib/hr/permission-types';

/** What is sent to change leave, balances and permission, and what is read again after it. */
const idOf = encodeURIComponent;

/** Leave makes the result of a day, new days can turn unpaid leave into paid leave, and the first balance closes two settings. The website's hooks/use-leave. */
export const LEAVE_CHANGES = [hrKeys.leave, hrKeys.permission, hrKeys.attendance, hrKeys.histories, hrKeys.settings] as const;
/** Permission changes the result of a day, and half a day of leave can stand for it, also as the first leave. */
export const PERMISSION_CHANGES = [hrKeys.permission, hrKeys.leave, hrKeys.attendance, hrKeys.histories, hrKeys.settings] as const;

/** The server works through the people one after the other. */
const MANY_MS = 120_000;
type Saving = { key: string; reason: string };
/** Leave for many people at once. Without `saving` the server only says what it would take from each. */
export const recordManyRequest = (entry: LeaveEntry, saving?: Saving): HrRequest => ({ ...recordLeaveRequest(entry, saving), timeoutMs: MANY_MS });

/** `version`: of the record as it is on screen. When somebody has changed it since, nothing is saved. */
type Opened = { id: string; version: number };
/** Without a reason nothing is saved: the server only says what it would take. */
const savedWith = (reason: string | undefined) => (reason === undefined ? { preview: true } : { reason, preview: false });
const previewed = (reason: string | undefined) => (reason === undefined ? { preview: true as const } : {});

const leave = (id: string) => `/hr-leave/requests/${idOf(id)}`;
export const changeLeaveRequest = ({ id, version }: Opened, { from, to, part }: LeavePeriod, reason?: string): HrRequest => ({
  path: `${leave(id)}/change`, body: { version, from, to, part, ...savedWith(reason) }, isOne: true, ...previewed(reason),
});
export const takeOutRequest = ({ id, version }: Opened, dates: string[], reason: string): HrRequest => ({ path: `${leave(id)}/take-out`, body: { version, dates, reason }, isOne: true });
export const cancelLeaveRequest = ({ id, version }: Opened, reason: string): HrRequest => ({ path: `${leave(id)}/cancel`, body: { version, reason }, isOne: true });

/** A plus gives days, a minus takes them away. `giveBy`: only of an added day off that is owed. */
export type NewLeaveLine = { typeId: string; days: number; day: string; giveBy?: string; reason: string };
/** `key`: made once for each line, so that sending it twice adds it once. */
export const addDaysRequest = (employeeId: string, line: NewLeaveLine, key: string): HrRequest => ({ path: `/hr-leave/balances/${idOf(employeeId)}/lines`, body: { ...line, key }, isOne: true });
/** `was`: the number that was on screen. When it is another one by now, nothing is saved. */
export const setOpeningRequest = (employeeId: string, days: { typeId: string; days: number; was: number | null }[]): HrRequest => ({ method: 'PUT', path: `/hr-leave/opening/${idOf(employeeId)}`, body: { days }, isOne: true });

const TYPES = '/hr-leave/types';
/** From `validFrom` on. */
type RulesFrom = LeaveRules & { validFrom: string };
/** `key`: made once for each type that is added, so that sending it twice adds it once. */
export const addTypeRequest = (type: RulesFrom & { kind: LeaveKind; name: string; shortName: string }, key: string): HrRequest => ({ path: TYPES, body: { ...type, key }, isOne: true });
/** Another name, or into the archive and out of it. */
export const updateTypeRequest = ({ id, version }: Opened, change: { name?: string; shortName?: string; archived?: boolean }): HrRequest => ({ method: 'PATCH', path: `${TYPES}/${idOf(id)}`, body: { version, ...change }, isOne: true });
export const setRulesRequest = ({ id, version }: Opened, rules: RulesFrom): HrRequest => ({ path: `${TYPES}/${idOf(id)}/versions`, body: { version, ...rules }, isOne: true });
/** Rules that have not started. */
export const takeBackRulesRequest = ({ id, version }: Opened, versionId: string): HrRequest => ({ method: 'DELETE', path: `${TYPES}/${idOf(id)}/versions/${idOf(versionId)}`, params: { version }, isOne: true });

/** `checked`: of the numbers that were on screen. `key`: made once for each yes, so that sending it twice confirms once. */
export const confirmYearRequest = (year: number, body: { key: string; checked: string; changes: CarriedOver[] }): HrRequest => ({ path: `/hr-leave/years/${year}/confirm`, body, isOne: true, timeoutMs: MANY_MS });

const permission = (id: string) => `/hr-permission/${idOf(id)}`;
export type PermissionEntry = PermissionTimes & { employeeId: string; as: RecordAs };
/** `over`: what happens with the time above the limits. */
export const recordPermissionRequest = (entry: PermissionEntry, saving?: Saving & { over: OverChoice }): HrRequest => ({
  path: '/hr-permission', isOne: true, ...(saving ? { body: { ...entry, ...saving, preview: false } } : { body: { ...entry, preview: true }, preview: true as const }),
});
export const changePermissionRequest = ({ id, version }: Opened, { date, from, to }: PermissionTimes, reason?: string): HrRequest => ({
  path: `${permission(id)}/change`, body: { version, date, from, to, ...savedWith(reason) }, isOne: true, ...previewed(reason),
});
export const cancelPermissionRequest = ({ id, version }: Opened, reason: string): HrRequest => ({ path: `${permission(id)}/cancel`, body: { version, reason }, isOne: true });
