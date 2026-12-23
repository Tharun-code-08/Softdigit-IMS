import { addDays, addMonths, eachDay, formatDate, formatLength, formatMonth, formatRange, isTime, minutesOf, weekdayOf } from '../data/dates';
import * as sample from '../data/sample';
import type {
  AttendanceMonth, AttendanceRow, Dashboard, Employee, EmployeeForm, Fact, Holiday, HrPart, HrRequest, LeaveType, LineKind, Me, MonthLock,
  PartId, PayComponent, PayLine, Payslip, PayslipLine, PayrollRun, PermissionPolicy, RequestFacts, RequestStatus, RosterCell, RosterRow, Shift, Shop,
} from '../data/types';

/*
  A server in memory, so every screen of the HR design can be used before it is connected to the API.
  It keeps the rules the design relies on: a locked month refuses changes, one payroll run a month,
  a rejection needs a reason, people without a pay structure are skipped, and so on.
  Replace the functions of `hr-api.ts` with real calls and delete this file.
*/

/** What the server says when it refuses. `field` names the field to mark, when there is one. */
export class HrError extends Error {
  constructor(message: string, readonly field?: string) { super(message); }
}

export const SAMPLES = [
  'default', 'parts-off', 'no-employees', 'no-requests', 'month-locked',
  'no-runs', 'payroll-built', 'payroll-review', 'payroll-no-approval', 'payroll-approved', 'payroll-paid',
] as const;
export type SampleName = (typeof SAMPLES)[number];

type StoredRun = Omit<PayrollRun, 'totals'>;
type Assignment = { employeeIds: string[]; shiftId: string; from: string; to: string; weekOff: string };
type ByHand = { status: 'present' | 'late'; in: string; out: string; by: string; reason: string };

const ME = 'Suganya Natarajan';
const THIS_MONTH = sample.TODAY.slice(0, 7);
const LAST_MONTH = addMonths(THIS_MONTH, -1);

function createStore(name: SampleName) {
  const store = {
    canApprovePayroll: name !== 'payroll-no-approval',
    employees: name === 'no-employees' ? [] : sample.employees(),
    shifts: sample.shifts(),
    shops: sample.shops(),
    holidays: sample.holidays(),
    punches: sample.todayPunches(),
    byHand: new Map<string, ByHand>(),
    assignments: [] as Assignment[],
    locks: new Map<string, MonthLock>(name === 'month-locked' ? [[LAST_MONTH, { by: ME, at: '2026-12-02T11:20' }]] : []),
    requests: sample.requests().filter((request) => name !== 'no-requests' || request.status !== 'waiting'),
    leaveTypes: sample.leaveTypes(),
    permission: sample.permissionPolicy(),
    components: sample.components(),
    structures: sample.structures(),
    runs: [] as StoredRun[],
    parts: { attendance: name !== 'parts-off', leave: name !== 'parts-off', statutory: false } as Record<PartId, boolean>,
  };
  if (name === 'parts-off') store.employees = store.employees.map((employee) => ({ ...employee, access: 'not-invited' as const }));
  return store;
}

let db = createStore('default');

/** Start again from one of the drawn situations. */
export function resetSample(name: SampleName = 'default') {
  db = createStore(name);
  if (name === 'no-runs') return;
  db.runs = [
    emptyRun(THIS_MONTH),
    paidRun('2026-11', '2026-11-30', {}),
    paidRun('2026-10', '2026-10-31', { 'EMP-00011': -750 }),
    paidRun('2026-09', '2026-09-30', { 'EMP-00002': 610 }, ['EMP-00011']),
  ];
  if (!name.startsWith('payroll-')) return;
  const run = findRun(THIS_MONTH);
  build(run);
  for (const payslip of run.payslips) {
    const tax = sample.HAND_TAX[payslip.employeeId];
    if (tax) payslip.lines.push({ name: 'TDS (income tax)', kind: 'deduction', amount: tax, byHand: true });
  }
  if (name === 'payroll-built') return;
  run.status = 'review';
  if (name === 'payroll-review' || name === 'payroll-no-approval') return;
  run.status = 'approved';
  run.approved = { by: ME, at: '2026-12-30T16:40' };
  if (name === 'payroll-approved') return;
  run.status = 'paid';
  run.paid = { on: '2026-12-31', reference: 'NEFT-2026-12-0117' };
}

/* ---------- people ---------- */

const person = (id: string) => {
  const found = db.employees.find((employee) => employee.id === id);
  if (!found) throw new HrError('This employee is not on the roster.');
  return found;
};
const onRoster = () => db.employees.filter((employee) => employee.status !== 'archived');

export const me = (): Me => ({ name: ME, firstName: 'Suganya', company: sample.COMPANY, canApprovePayroll: db.canApprovePayroll, today: sample.TODAY, now: sample.NOW });
export const listEmployees = (): Employee[] => db.employees;
export const nextEmployeeId = () => `EMP-${String(Math.max(0, ...db.employees.map((employee) => Number(employee.id.slice(4)))) + 1).padStart(5, '0')}`;

export function saveEmployee({ id, form }: { id?: string; form: EmployeeForm }): Employee {
  if (!form.name.trim()) throw new HrError('Enter the employee’s full name.', 'name');
  if (id) {
    Object.assign(person(id), form);
    return person(id);
  }
  const employee: Employee = { ...form, name: form.name.trim(), id: nextEmployeeId(), access: 'not-invited', shiftId: db.shifts[0]?.id ?? '' };
  db.employees = [employee, ...db.employees];
  return employee;
}

export function inviteToApp({ employeeId, phone }: { employeeId: string; phone: string; role: string; shopId: string }): Employee {
  if (phone.replace(/\D/g, '').length < 10) throw new HrError('Enter a mobile number with its country code.', 'phone');
  const employee = person(employeeId);
  employee.phone = phone;
  employee.access = 'invited';
  return employee;
}

/* ---------- attendance ---------- */

const shiftById = (id: string) => db.shifts.find((shift) => shift.id === id);
const FALLBACK_SHIFT: Shift = { id: '', name: 'No shift', starts: '00:00', ends: '00:00' };

function assignmentFor(employeeId: string, date: string) {
  return [...db.assignments].reverse().find((item) => item.employeeIds.includes(employeeId) && item.from <= date && date <= item.to);
}
const shiftOn = (employee: Employee, date: string) => shiftById(assignmentFor(employee.id, date)?.shiftId ?? employee.shiftId) ?? FALLBACK_SHIFT;
const approvedLeaveOn = (employeeId: string, date: string) =>
  db.requests.some((request) => request.kind === 'leave' && request.status === 'approved' && request.employeeId === employeeId && request.from <= date && date <= request.to);
const holidayDates = () => new Set(db.holidays.map((holiday) => holiday.date));

export function attendanceOn(date: string): AttendanceRow[] {
  const month = date.slice(0, 7);
  const holidays = holidayDates();
  const order = db.punches.map((punch) => punch.employeeId);
  const place = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length);
  return onRoster().sort((a, b) => place(a.id) - place(b.id)).flatMap((employee): AttendanceRow[] => {
    const shift = shiftOn(employee, date);
    const base = { employeeId: employee.id, shopId: employee.shopId, name: employee.name, designation: employee.designation, shift, out: null, flag: null, evidence: null, byHand: null };
    const hand = db.byHand.get(`${employee.id} ${date}`);
    const punch = date === sample.TODAY ? db.punches.find((item) => item.employeeId === employee.id) : undefined;
    if (hand) return [{ ...base, ...punch, status: hand.status, in: hand.in, out: hand.out, byHand: { by: hand.by, reason: hand.reason } }];
    if (punch) return [{ ...base, ...punch }];
    if (approvedLeaveOn(employee.id, date)) return [{ ...base, status: 'leave', in: null }];
    if (date >= sample.TODAY) return [];
    const code = sample.monthCodes(month, employee.id, holidays, undefined)[Number(date.slice(8)) - 1];
    if (code === 'W' || code === 'H' || code === '.') return [];
    if (code === 'A' || code === 'V') return [{ ...base, status: code === 'A' ? 'absent' : 'leave', in: null }];
    return [{ ...base, status: code === 'L' ? 'late' : 'present', in: code === 'L' ? '09:12' : '08:54', out: '18:04', flag: code === 'R' ? 'outside' : null }];
  });
}

export function attendanceMonth(month: string): AttendanceMonth {
  const holidays = holidayDates();
  const rows = onRoster()
    .sort((a, b) => order(a.id) - order(b.id))
    .map((employee) => {
      const today = db.byHand.get(`${employee.id} ${sample.TODAY}`)?.status ?? db.punches.find((punch) => punch.employeeId === employee.id)?.status;
      const days = sample.monthCodes(month, employee.id, holidays, today).map((code, index) => {
        const date = addDays(`${month}-01`, index);
        const hand = db.byHand.get(`${employee.id} ${date}`);
        if (hand) return hand.status === 'late' ? 'L' as const : 'P' as const;
        return code === 'P' && approvedLeaveOn(employee.id, date) ? 'V' as const : code;
      });
      return { employeeId: employee.id, shopId: employee.shopId, name: employee.name, days };
    });
  const review = rows.flatMap((row) => row.days.flatMap((code, index) => (code === 'R' ? [{ employeeId: row.employeeId, name: row.name, date: addDays(`${month}-01`, index) }] : [])));
  return { month, rows, review, lock: lockOf(month) };
}
const order = (id: string) => { const at = sample.MONTH_ORDER.indexOf(id); return at < 0 ? sample.MONTH_ORDER.length : at; };
const lockOf = (month: string): MonthLock | null =>
  db.locks.get(month) ?? (month < LAST_MONTH ? { by: ME, at: `${addMonths(month, 1)}-02T11:20` } : null);

export function enterByHand({ employeeId, date, from, to, reason }: { employeeId: string; date: string; from: string; to: string; reason: string }) {
  const shift = shiftOn(person(employeeId), date);
  if (lockOf(date.slice(0, 7))) throw new HrError(`${formatMonth(date.slice(0, 7))} is locked. Attendance can no longer be entered by hand.`);
  if (date > sample.TODAY) throw new HrError('Choose today or an earlier day.', 'date');
  if (!isTime(from)) throw new HrError('Enter a time like 09:00.', 'from');
  if (!isTime(to)) throw new HrError('Enter a time like 18:00.', 'to');
  if (minutesOf(to) <= minutesOf(from) && shift.ends > shift.starts) throw new HrError(`Choose a time after ${from}.`, 'to');
  if (!reason.trim()) throw new HrError('Write why this is being entered by hand.', 'reason');
  db.byHand.set(`${employeeId} ${date}`, { status: from > shift.starts ? 'late' : 'present', in: from, out: to, by: ME, reason: reason.trim() });
}

export function lockMonth(month: string) {
  if (lockOf(month)) throw new HrError(`${formatMonth(month)} is already locked.`);
  db.locks.set(month, { by: ME, at: sample.NOW });
}

/* ---------- roster, shifts, holidays, shops ---------- */

function rosterCell(employee: Employee, date: string): RosterCell {
  const holiday = db.holidays.find((item) => item.date === date);
  if (holiday) return { kind: 'holiday', label: holiday.name };
  if (weekdayOf(date) === Number(assignmentFor(employee.id, date)?.weekOff ?? 0)) return { kind: 'week-off', label: 'Week off' };
  if (approvedLeaveOn(employee.id, date)) return { kind: 'leave', label: 'Leave' };
  return { kind: 'shift', label: shiftOn(employee, date).name };
}
export function roster(monday: string): RosterRow[] {
  const days = eachDay(monday, addDays(monday, 6));
  return onRoster().sort((a, b) => order(a.id) - order(b.id)).map((employee) => ({ employeeId: employee.id, shopId: employee.shopId, name: employee.name, cells: days.map((day) => rosterCell(employee, day)) }));
}
export function assignShifts(input: Assignment) {
  if (!input.employeeIds.length) throw new HrError('Choose at least one person.', 'people');
  if (!shiftById(input.shiftId)) throw new HrError('Choose a shift.', 'shift');
  if (!input.from) throw new HrError('Choose the first day.', 'from');
  if (!input.to || input.to < input.from) throw new HrError('Choose a day on or after the first day.', 'to');
  db.assignments.push(input);
}

export const listShifts = (): (Shift & { people: number })[] =>
  db.shifts.map((shift) => ({ ...shift, people: onRoster().filter((employee) => shiftOn(employee, sample.TODAY).id === shift.id).length }));
export function saveShift({ id, name, starts, ends }: { id?: string; name: string; starts: string; ends: string }) {
  if (!name.trim()) throw new HrError('Enter a name.', 'name');
  if (db.shifts.some((shift) => shift.id !== id && shift.name.toLowerCase() === name.trim().toLowerCase())) throw new HrError(`There is already a shift called ${name.trim()}.`, 'name');
  if (!isTime(starts)) throw new HrError('Enter a time like 09:00.', 'starts');
  if (!isTime(ends) || ends === starts) throw new HrError('Enter a time like 18:00.', 'ends');
  const shift = shiftById(id ?? '');
  if (shift) Object.assign(shift, { name: name.trim(), starts, ends });
  else db.shifts.push({ id: `shift-${db.shifts.length + 1}`, name: name.trim(), starts, ends });
}

export const listHolidays = (): Holiday[] => [...db.holidays].sort((a, b) => a.date.localeCompare(b.date));
export function saveHoliday({ id, date, name, appliesTo }: { id?: string; date: string; name: string; appliesTo: string }) {
  if (!date) throw new HrError('Choose a date.', 'date');
  if (db.holidays.some((holiday) => holiday.id !== id && holiday.date === date)) throw new HrError(`${formatDate(date)} is already a holiday.`, 'date');
  if (!name.trim()) throw new HrError('Enter a name.', 'name');
  db.holidays = [...db.holidays.filter((holiday) => holiday.id !== id), { id: id ?? date, date, name: name.trim(), appliesTo }];
}
export function removeHoliday(id: string) { db.holidays = db.holidays.filter((holiday) => holiday.id !== id); }

export const listShops = (): Shop[] => db.shops;
export function saveShopRules(next: Shop) {
  const within = (value: string, limit: number) => value.trim() !== '' && Math.abs(Number(value)) <= limit;
  if (!within(next.latitude, 90)) throw new HrError('Enter a number from -90 to 90.', 'latitude');
  if (!within(next.longitude, 180)) throw new HrError('Enter a number from -180 to 180.', 'longitude');
  if (!(next.radius > 0)) throw new HrError('Enter a radius in metres.', 'radius');
  db.shops = db.shops.map((shop) => (shop.id === next.id ? next : shop));
}

/* ---------- leave, permission, approvals ---------- */

const bySent = (a: HrRequest, b: HrRequest) => b.sentAt.localeCompare(a.sentAt);
/** Waiting first, then the newest. */
export const listRequests = (): HrRequest[] =>
  [...db.requests].sort((a, b) => Number(b.status === 'waiting') - Number(a.status === 'waiting') || bySent(a, b));

const requestById = (id: string) => {
  const request = db.requests.find((item) => item.id === id);
  if (!request) throw new HrError('This request no longer exists.');
  return request;
};
const permissionMinutes = (employeeId: string, month: string) =>
  db.requests.reduce((sum, item) => (item.kind === 'permission' && item.status === 'approved' && item.employeeId === employeeId && item.date.startsWith(month) ? sum + minutesOf(item.to) - minutesOf(item.from) : sum), 0);
const daysText = (days: number) => (days === 1 ? '1 day' : `${days} days`);

export function requestFacts(id: string): RequestFacts {
  const request = requestById(id);
  if (request.kind === 'leave') {
    const now = sample.BALANCES[request.employeeId]?.[request.type] ?? sample.DEFAULT_BALANCE;
    const context = eachDay(request.from, request.to).filter((day) => weekdayOf(day) !== 0 && !holidayDates().has(day)).map((day): Fact => ({
      label: `Also away, ${formatRange(day, day)}`,
      value: onRoster().filter((employee) => employee.id !== request.employeeId && approvedLeaveOn(employee.id, day)).map((employee) => employee.name.split(' ')[0]).join(', ') || 'Nobody',
    }));
    return { request, effect: [{ label: `${request.type} now`, value: daysText(now) }, { label: 'After this', value: daysText(now - request.days) }], context };
  }
  if (request.kind === 'permission') {
    const used = permissionMinutes(request.employeeId, request.date.slice(0, 7));
    const length = minutesOf(request.to) - minutesOf(request.from);
    return {
      request,
      effect: [{ label: 'Used this month', value: formatLength(used) }, { label: 'After this', value: formatLength(used + length) }],
      context: [{ label: 'Length', value: formatLength(length) }, { label: 'Monthly limit', value: `${db.permission.hoursPerMonth} h` }],
    };
  }
  return {
    request,
    effect: [{ label: `Recorded ${request.what}`, value: 'None' }, { label: 'Asked for', value: request.time }],
    context: [{ label: 'Month', value: lockOf(request.date.slice(0, 7)) ? 'Locked' : 'Open' }],
  };
}

export function decideRequest({ id, decision, comment }: { id: string; decision: Extract<RequestStatus, 'approved' | 'rejected'>; comment: string }): HrRequest {
  const request = requestById(id);
  if (request.status !== 'waiting') throw new HrError('Someone has already decided this request.');
  if (decision === 'rejected' && !comment.trim()) throw new HrError(`Write a reason. ${request.name.split(' ')[0]} will read it.`, 'comment');
  if (decision === 'approved' && request.kind === 'correction' && lockOf(request.date.slice(0, 7))) throw new HrError(`${formatMonth(request.date.slice(0, 7))} is locked, so this day can no longer change.`);
  Object.assign(request, { status: decision, decidedBy: ME, comment: comment.trim() });
  return request;
}

export const listLeaveTypes = (): LeaveType[] => db.leaveTypes;
export function saveLeaveType({ id, name, days, whenOver }: { id?: string; name: string; days: string; whenOver: LeaveType['whenOver'] }) {
  if (!name.trim()) throw new HrError('Enter a name.', 'name');
  const unlimited = whenOver === 'none';
  const count = Number(days);
  if (!unlimited && (!days.trim() || !(count > 0) || !Number.isInteger(count * 2))) throw new HrError('Enter whole or half days, like 12 or 0.5.', 'days');
  const type = db.leaveTypes.find((item) => item.id === id);
  const next = { name: name.trim(), days: unlimited ? null : count, whenOver };
  if (type) Object.assign(type, next);
  else db.leaveTypes.push({ id: `type-${db.leaveTypes.length + 1}`, people: onRoster().length, ...next });
}

export const permissionPolicy = (): PermissionPolicy => db.permission;
export function savePermissionPolicy(policy: PermissionPolicy) {
  if (!(Number(policy.hoursPerMonth) > 0)) throw new HrError('Enter the hours, like 4.', 'hours');
  db.permission = policy;
}

/* ---------- payroll ---------- */

const emptyRun = (month: string, note = ''): StoredRun => ({ month, status: 'draft', note, payslips: [], skipped: [], approved: null, paid: null });
const findRun = (month: string) => {
  const run = db.runs.find((item) => item.month === month);
  if (!run) throw new HrError(`${formatMonth(month)} has no payroll run.`);
  return run;
};
const lineOf = ({ code, amount }: PayLine): PayslipLine => {
  const component = db.components.find((item) => item.code === code);
  return { name: component?.name ?? code, kind: component?.kind ?? 'deduction', amount, byHand: false };
};
const sum = (lines: PayslipLine[], kind: LineKind) => lines.reduce((total, line) => (line.kind === kind ? total + line.amount : total), 0);
const withTotals = (payslip: Payslip): Payslip => {
  const [gross, deductions] = [sum(payslip.lines, 'earning'), sum(payslip.lines, 'deduction')];
  return { ...payslip, gross, deductions, net: gross - deductions };
};
function build(run: StoredRun, without: string[] = []) {
  const people = onRoster().filter((employee) => !without.includes(employee.id));
  const paid = people.filter((employee) => db.structures[employee.id]?.length);
  run.payslips = paid.map((employee) => ({ employeeId: employee.id, name: employee.name, lines: db.structures[employee.id].map(lineOf), gross: 0, deductions: 0, net: 0 }));
  run.skipped = without.length ? [] : people.filter((employee) => !paid.includes(employee)).map((employee) => employee.name);
}
function paidRun(month: string, on: string, extra: Record<string, number>, without: string[] = []): StoredRun {
  const run = emptyRun(month);
  build(run, without);
  for (const payslip of run.payslips) {
    const tax = (sample.HAND_TAX[payslip.employeeId] ?? 0) + (extra[payslip.employeeId] ?? 0);
    if (tax) payslip.lines.push({ name: 'TDS (income tax)', kind: 'deduction', amount: tax, byHand: true });
  }
  return { ...run, skipped: [], status: 'paid', approved: { by: ME, at: `${on}T16:40` }, paid: { on, reference: `NEFT-${month}-0109` } };
}
function shownRun(run: StoredRun): PayrollRun {
  const payslips = run.payslips.map(withTotals);
  const total = (pick: (payslip: Payslip) => number) => payslips.reduce((all, payslip) => all + pick(payslip), 0);
  return { ...run, payslips, totals: { staff: payslips.length, gross: total((p) => p.gross), deductions: total((p) => p.deductions), net: total((p) => p.net), lines: total((p) => p.lines.length) } };
}
const needs = (run: StoredRun, ...allowed: StoredRun['status'][]) => {
  if (!allowed.includes(run.status)) throw new HrError('This run has moved on. Open it again to see where it stands.');
};

export const listRuns = (): PayrollRun[] => [...db.runs].sort((a, b) => b.month.localeCompare(a.month)).map(shownRun);
export const payrollRun = (month: string): PayrollRun => shownRun(findRun(month));
export function startRun({ month, note }: { month: string; note: string }) {
  if (db.runs.some((run) => run.month === month)) throw new HrError(`${formatMonth(month)} already has a run`, 'month');
  db.runs.push(emptyRun(month, note.trim()));
}
export function buildPayslips(month: string) {
  const run = findRun(month);
  needs(run, 'draft');
  build(run);
}
export function addPayslipLine({ month, employeeId, name, kind, amount }: { month: string; employeeId: string; name: string; kind: LineKind; amount: string }) {
  const run = findRun(month);
  needs(run, 'draft', 'review');
  if (!name.trim()) throw new HrError('Enter a name.', 'name');
  const value = rupees(amount);
  run.payslips.find((payslip) => payslip.employeeId === employeeId)?.lines.push({ name: name.trim(), kind, amount: value, byHand: true });
}
function rupees(text: string) {
  const value = Number(text.replace(/,/g, ''));
  if (!text.trim() || !(value >= 0.01)) throw new HrError('Enter an amount of at least 0.01.', 'amount');
  return Math.round(value * 100) / 100;
}
export function sendForReview(month: string) {
  const run = findRun(month);
  needs(run, 'draft');
  if (!run.payslips.length) throw new HrError('Build the payslips first.');
  run.status = 'review';
}
export function approveRun(month: string) {
  const run = findRun(month);
  needs(run, 'review');
  if (!db.canApprovePayroll) throw new HrError('Approving is for the Owner, an Admin or the Accountant.');
  run.status = 'approved';
  run.approved = { by: ME, at: sample.NOW };
}
export function recordPayment({ month, reference }: { month: string; reference: string }) {
  const run = findRun(month);
  needs(run, 'approved');
  if (!reference.trim()) throw new HrError('Enter the payment reference.', 'reference');
  if (reference.trim().length > 100) throw new HrError('Use up to 100 characters.', 'reference');
  run.status = 'paid';
  run.paid = { on: sample.TODAY, reference: reference.trim() };
}

export const listComponents = (): PayComponent[] => db.components;
export function addComponent({ code, name, kind, statutory }: Omit<PayComponent, 'archived'>) {
  const id = code.trim().toUpperCase();
  if (!id || id.length > 20) throw new HrError('Enter a code of up to 20 characters.', 'code');
  if (db.components.some((component) => component.code === id)) throw new HrError(`${id} is already used.`, 'code');
  if (!name.trim() || name.trim().length > 100) throw new HrError('Enter a name of up to 100 characters.', 'name');
  db.components.push({ code: id, name: name.trim(), kind, statutory, archived: false });
}
export function setComponentArchived({ code, archived }: { code: string; archived: boolean }) {
  db.components = db.components.map((component) => (component.code === code ? { ...component, archived } : component));
}
export const payStructure = (employeeId: string): PayLine[] => db.structures[employeeId] ?? [];
export function setPayLine({ employeeId, code, amount, from }: { employeeId: string; code: string; amount: string; from: string }) {
  if (!code) throw new HrError('Choose a component.', 'code');
  const line = { code, amount: rupees(amount), from: from || sample.TODAY };
  const lines = payStructure(employeeId);
  const at = lines.findIndex((item) => item.code === code);
  db.structures[employeeId] = at < 0 ? [...lines, line] : lines.map((item, index) => (index === at ? line : item));
}
export function removePayLine({ employeeId, code }: { employeeId: string; code: string }) {
  db.structures[employeeId] = payStructure(employeeId).filter((line) => line.code !== code);
}

/* ---------- parts and dashboard ---------- */

export function listParts(): HrPart[] {
  const located = db.shops.filter((shop) => shop.latitude && shop.longitude && shop.radius > 0).length;
  const statutory = db.components.filter((component) => component.statutory && !component.archived).length;
  const count = (n: number, one: string, many: string) => ({ ok: n > 0, text: n === 1 ? `1 ${one}` : `${n} ${many}` });
  return [
    {
      id: 'attendance', name: 'Attendance', about: 'Check in and out on the phone, the daily report and the month.', on: db.parts.attendance,
      checks: [
        count(db.shifts.length, 'shift is set', 'shifts are set'),
        count(located, 'shop has a location and a radius', 'shops have a location and a radius'),
        { ok: onRoster().every((employee) => shiftById(employee.shiftId)), text: 'The roster covers the next 7 days' },
      ],
    },
    {
      id: 'leave', name: 'Leave and permission', about: 'Leave requests, permission requests and approvals.', on: db.parts.leave,
      checks: [count(db.leaveTypes.length, 'leave type is set', 'leave types are set'), { ok: Number(db.permission.hoursPerMonth) > 0, text: 'The permission limit is set' }],
    },
    {
      id: 'statutory', name: 'Statutory payroll', about: 'PF, ESI and TDS as part of a payroll run.', on: db.parts.statutory,
      checks: [count(statutory, 'statutory component exists', 'statutory components exist'), { ok: false, text: 'Not ready: the run does not calculate statutory amounts yet' }],
    },
  ];
}
export function setPart({ id, on }: { id: PartId; on: boolean }) {
  const part = listParts().find((item) => item.id === id)!;
  if (on && part.checks.some((check) => !check.ok)) throw new HrError(`${part.name} is not ready yet.`);
  db.parts[id] = on;
}

export function dashboard(): Dashboard {
  const today = attendanceOn(sample.TODAY);
  const roster = onRoster();
  const present = today.filter((row) => row.status === 'present').length;
  const waiting = db.requests.filter((request) => request.status === 'waiting');
  const month = attendanceMonth(LAST_MONTH);
  const run = db.runs.find((item) => item.month === THIS_MONTH);
  const access = { using: 0, invited: 0, 'not-invited': 0 };
  roster.forEach((employee) => { access[employee.access] += 1; });
  const bars = (list: readonly (readonly [string, number])[], label: string) => [...list.map(([name, value]) => ({ label: name, value })), { label, value: present, now: true }];
  return {
    today: sample.TODAY,
    shop: db.shops[0].name,
    attendanceOn: db.parts.attendance && db.parts.leave,
    roster: roster.length,
    present,
    waiting: waiting.length,
    oldestWaiting: waiting.length ? waiting.map((request) => request.sentAt).sort()[0] : null,
    onNotice: roster.filter((employee) => employee.status === 'notice').length,
    flagged: today.filter((row) => row.flag).length,
    unlockedMonth: month.lock ? null : { month: month.month, review: month.review.length },
    payroll: { month: THIS_MONTH, state: !run ? 'No run yet' : !run.payslips.length ? 'No payslips yet' : { draft: 'Draft', review: 'Waiting for approval', approved: 'Approved, not paid yet', paid: 'Paid' }[run.status] },
    away: [
      ...roster.filter((employee) => approvedLeaveOn(employee.id, sample.TODAY)).map((employee) => ({ employeeId: employee.id, name: employee.name, text: 'On leave, all day' })),
      ...db.requests.flatMap((request) => (request.kind === 'permission' && request.status === 'approved' && request.date === sample.TODAY ? [{ employeeId: request.employeeId, name: request.name, text: `Permission, ${request.from} to ${request.to}` }] : [])),
    ],
    access,
    onTime: { '1W': bars(sample.ON_TIME['1W'], 'Today'), '1M': bars(sample.ON_TIME['1M'], 'This week'), '3M': bars(sample.ON_TIME['3M'], 'This month') },
  };
}

resetSample();
