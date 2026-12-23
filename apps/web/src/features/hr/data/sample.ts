import { addDays, daysInMonth, weekdayOf } from './dates';
import type {
  AttendanceFlag, AttendanceStatus, CorrectionRequest, DayCode, Employee, Evidence, Holiday, HrRequest, LeaveRequest, LeaveType,
  PayComponent, PayLine, PermissionPolicy, PermissionRequest, Shift, Shop,
} from './types';

/*
  Fictional people and numbers from the Figma file. Nothing here is real, and nothing here ships:
  the /hr routes are registered in development only.
*/
export const TODAY = '2026-12-23';
export const NOW = `${TODAY}T10:20`;
export const COMPANY = 'Meenakshi Textiles';

type Person = [id: string, name: string, department: string, designation: string, joined: string, access: Employee['access'], shiftId?: string];

/* In the order the list opens in. */
const PEOPLE: Person[] = [
  ['EMP-00011', 'Priya Raman', 'Sales', 'Sales Associate', '2024-03-04', 'using'],
  ['EMP-00002', 'Lakshmi Narayanan', 'Sales', 'Shop Manager', '2019-06-12', 'using'],
  ['EMP-00005', 'Arun Kumar', 'Billing', 'Cashier', '2022-01-03', 'using'],
  ['EMP-00004', 'Vigneshwaran Thirunavukkarasu', 'Sales', 'Senior Sales Associate', '2020-08-20', 'using'],
  ['EMP-00012', 'Mohammed Irfan', 'Sales', 'Sales Associate', '2024-07-15', 'invited'],
  ['EMP-00007', 'Fathima Begum', 'Tailoring', 'Tailor', '2022-11-09', 'using'],
  ['EMP-00003', 'Sangeetha Balasubramaniam', 'Billing', 'Billing Executive', '2020-02-01', 'using'],
  ['EMP-00009', 'Ramesh Pandian', 'Stock', 'Stock Assistant', '2023-05-18', 'not-invited', 'night'],
  ['EMP-00006', 'Deepa Venkataraman', 'Sales', 'Sales Associate', '2022-06-06', 'using'],
  ['EMP-00008', 'Karthik Subramanian', 'Stock', 'Stock Assistant', '2023-02-13', 'using', 'morning'],
  ['EMP-00010', 'Anitha Joseph', 'Tailoring', 'Tailor', '2023-10-02', 'using', 'morning'],
  ['EMP-00013', 'Naveen Raj', 'Stock', 'Delivery Executive', '2025-01-20', 'using'],
  ['EMP-00014', 'Meera Krishnan', 'Accounts', 'Accounts Assistant', '2025-08-11', 'invited'],
  ['EMP-00001', 'Suganya Natarajan', 'Accounts', 'HR Manager', '2019-06-03', 'using'],
];

export const EMPTY_FORM = {
  name: '', email: '', phone: '', birthDate: '', emergencyContact: '', address: '',
  department: 'Sales', designation: '', employmentType: 'Full time', shopId: 'anna-nagar', reportsTo: 'EMP-00002', status: 'active' as const, joined: '',
  payBasis: 'Per month', basicPay: '', accountHolder: '', accountNumber: '', ifsc: '', upi: '',
};

export const employees = (): Employee[] => PEOPLE.map(([id, name, department, designation, joined, access, shiftId = 'general']) => {
  const priya = id === 'EMP-00011';
  const n = Number(id.slice(4));
  return {
    ...EMPTY_FORM,
    id, name, department, designation, joined, access, shiftId,
    email: `${name.toLowerCase().split(' ').join('.')}@example.com`,
    phone: priya ? '+91 90000 00142' : id === 'EMP-00012' ? '+91 90000 00158' : `+91 90000 001${String(n + 60)}`,
    birthDate: priya ? '1996-08-14' : `19${85 + n}-0${(n % 9) + 1}-1${n % 10}`,
    emergencyContact: priya ? 'Raman K, +91 90000 00187' : '',
    address: '',
    reportsTo: id === 'EMP-00002' || id === 'EMP-00001' ? '' : 'EMP-00002',
    status: id === 'EMP-00003' ? 'notice' : 'active',
    basicPay: priya ? '14000' : '',
    accountHolder: name,
    accountNumber: `00000000${String(4500 + n * 7)}`,
    ifsc: 'TEST0000001',
  };
});

export const shifts = (): Shift[] => [
  { id: 'general', name: 'General', starts: '09:00', ends: '18:00' },
  { id: 'morning', name: 'Morning', starts: '07:00', ends: '15:00' },
  { id: 'night', name: 'Night', starts: '22:00', ends: '06:00' },
];

export const shops = (): Shop[] => [
  { id: 'anna-nagar', name: 'Anna Nagar shop', latitude: '13.0850', longitude: '80.2101', radius: 100, outside: 'flag', noLocation: 'flag' },
  { id: 'parrys', name: 'Parrys Corner warehouse', latitude: '13.0900', longitude: '80.2870', radius: 150, outside: 'refuse', noLocation: 'flag' },
];

export const holidays = (): Holiday[] => ([
  ['2026-01-01', 'New Year’s Day'], ['2026-01-14', 'Pongal'], ['2026-01-26', 'Republic Day'],
  ['2026-08-15', 'Independence Day'], ['2026-11-08', 'Deepavali'], ['2026-12-25', 'Christmas'],
] as const).map(([date, name]) => ({ id: date, date, name, appliesTo: 'All shops' }));

type Punch = { employeeId: string; status: AttendanceStatus; in: string | null; out: string | null; flag: AttendanceFlag | null; evidence: Evidence | null };

const AT_SHOP: Evidence = { phoneTime: '', location: 'At the shop', accuracy: '12 m' };
const punch = (employeeId: string, time: string, status: AttendanceStatus = 'present', flag: AttendanceFlag | null = null, evidence: Partial<Evidence> = {}): Punch =>
  ({ employeeId, status, in: time, out: null, flag, evidence: { ...AT_SHOP, phoneTime: `${time}, clock checked`, ...evidence } });
const away = (employeeId: string, status: 'absent' | 'leave'): Punch => ({ employeeId, status, in: null, out: null, flag: null, evidence: null });

export const todayPunches = (): Punch[] => [
  punch('EMP-00005', '08:51'),
  punch('EMP-00006', '08:58'),
  punch('EMP-00008', '07:14', 'late'),
  punch('EMP-00004', '09:22', 'late', 'outside', { phoneTime: '09:21, clock checked', location: 'About 1.2 km from the shop', accuracy: '18 m' }),
  away('EMP-00012', 'absent'),
  away('EMP-00007', 'leave'),
  punch('EMP-00003', '08:47', 'present', 'sent-late', { phoneTime: '08:47, sent at 09:31' }),
  punch('EMP-00011', '08:56'),
  punch('EMP-00013', '09:00', 'present', 'no-location', { location: 'The phone could not read it', accuracy: 'None' }),
  away('EMP-00009', 'leave'),
  punch('EMP-00001', '08:40'),
  punch('EMP-00002', '08:35'),
  punch('EMP-00010', '06:55'),
  punch('EMP-00014', '08:52'),
];

const DECEMBER: Record<string, string> = {
  'EMP-00005': 'PPPPPWPPPPPPWPLVPPLWPP', 'EMP-00006': 'PPPPPWPPLPPPWPPPAPPWPP', 'EMP-00008': 'PPLPPWLPPPAPWPPPPVPWPP',
  'EMP-00004': 'LPPPAWPPPPPPWPPPPPPWPP', 'EMP-00012': 'PPPPPWPPPPPPWPPPPPPWPP', 'EMP-00007': 'PPPPPWRPPPPPWLPPPLPWPA',
  'EMP-00003': 'PPPPPWPLPPPLWPPAPPPWPP', 'EMP-00011': 'PLPPPWPPPAPPWPPPPPPWPP', 'EMP-00010': 'PPPAPWPPPPPPWPPPPRPWPP',
  'EMP-00009': 'PPPPPWPPPPPPWPPPPPLWPP',
};
const TODAY_CODE: Record<AttendanceStatus, DayCode> = { present: 'P', late: 'L', absent: 'A', leave: 'V' };
/** The order of the month grid. */
export const MONTH_ORDER = ['EMP-00005', 'EMP-00006', 'EMP-00008', 'EMP-00004', 'EMP-00012', 'EMP-00007', 'EMP-00003', 'EMP-00011', 'EMP-00010', 'EMP-00009', 'EMP-00013', 'EMP-00014', 'EMP-00001', 'EMP-00002'];
const REVIEW_DAYS = ['EMP-00004 2026-11-12', 'EMP-00004 2026-11-21', 'EMP-00013 2026-11-18'];

export function monthCodes(month: string, employeeId: string, holidayDates: ReadonlySet<string>, statusToday: AttendanceStatus | undefined): DayCode[] {
  const drawn = month === TODAY.slice(0, 7) ? DECEMBER[employeeId] : undefined;
  const seed = Number(employeeId.slice(4)) * 7 + Number(month.slice(5));
  return Array.from({ length: daysInMonth(month) }, (_, index): DayCode => {
    const date = addDays(`${month}-01`, index);
    if (holidayDates.has(date)) return 'H';
    if (date > TODAY) return '.';
    if (date === TODAY && statusToday) return TODAY_CODE[statusToday];
    if (drawn?.[index]) return drawn[index] as DayCode;
    if (weekdayOf(date) === 0) return 'W';
    if (REVIEW_DAYS.includes(`${employeeId} ${date}`)) return 'R';
    const roll = (seed + index * 11) % 43;
    return roll === 5 ? 'L' : roll === 17 ? 'A' : 'P';
  });
}

const LAKSHMI = 'Lakshmi Narayanan';
const nameOf = (id: string) => PEOPLE.find((person) => person[0] === id)![1];
const leave = (n: number, employeeId: string, type: string, from: string, to: string, days: number, status: LeaveRequest['status'], sentAt: string): LeaveRequest => ({
  kind: 'leave', id: `LV-2026-${String(n).padStart(5, '0')}`, employeeId, name: nameOf(employeeId), type, from, to, days, status, sentAt,
  decidedBy: status === 'cancelled' ? null : LAKSHMI,
});

function earlierLeave(): LeaveRequest[] {
  const ids = PEOPLE.map((person) => person[0]);
  return Array.from({ length: 30 }, (_, index) => {
    const from = addDays('2026-10-19', -index * 9);
    const status = index === 7 || index === 19 ? 'rejected' : index === 12 ? 'cancelled' : 'approved';
    return leave(300 - index, ids[(index * 5) % ids.length], ['Casual', 'Sick', 'Earned'][index % 3], from, from, 1, status, `${addDays(from, -4)}T10:00`);
  });
}

export const requests = (): HrRequest[] => [
  leave(318, 'EMP-00011', 'Casual', '2026-12-24', '2026-12-26', 2, 'waiting', '2026-12-23T10:16'),
  leave(316, 'EMP-00007', 'Casual', '2026-12-31', '2026-12-31', 1, 'waiting', '2026-12-21T18:02'),
  leave(317, 'EMP-00007', 'Sick', '2026-12-23', '2026-12-24', 2, 'approved', '2026-12-22T20:40'),
  leave(315, 'EMP-00009', 'Sick', '2026-12-23', '2026-12-23', 1, 'approved', '2026-12-21T09:12'),
  leave(312, 'EMP-00008', 'Earned', '2026-12-18', '2026-12-18', 1, 'approved', '2026-12-14T11:20'),
  leave(306, 'EMP-00006', 'Sick', '2026-11-09', '2026-11-10', 2, 'rejected', '2026-11-08T21:05'),
  leave(303, 'EMP-00005', 'Casual', '2026-11-02', '2026-11-02', 1, 'cancelled', '2026-10-30T16:45'),
  leave(302, 'EMP-00005', 'Casual', '2026-12-16', '2026-12-16', 1, 'approved', '2026-10-29T12:00'),
  ...earlierLeave(),
  ...([
    ['PM-2026-00094', 'EMP-00005', '2026-12-30', '16:00', '17:30', 'waiting', '2026-12-23T09:48'],
    ['PM-2026-00093', 'EMP-00010', '2026-12-23', '10:00', '11:00', 'approved', '2026-12-22T17:10'],
    ['PM-2026-00092', 'EMP-00011', '2026-12-22', '15:00', '16:00', 'approved', '2026-12-21T12:30'],
  ] as const).map(([id, employeeId, date, from, to, status, sentAt]): PermissionRequest => ({
    kind: 'permission', id, employeeId, name: nameOf(employeeId), date, from, to, status, sentAt, decidedBy: LAKSHMI,
  })),
  {
    kind: 'correction', id: 'CR-2026-00041', employeeId: 'EMP-00004', name: nameOf('EMP-00004'), date: '2026-12-21', what: 'check-out', time: '18:05',
    status: 'waiting', sentAt: '2026-12-21T19:33', decidedBy: LAKSHMI,
  } satisfies CorrectionRequest,
];

/** Days left. Anyone not listed has the default. */
export const BALANCES: Record<string, Record<string, number>> = { 'EMP-00011': { Casual: 4.5 }, 'EMP-00007': { Casual: 3 } };
export const DEFAULT_BALANCE = 6;

export const leaveTypes = (): LeaveType[] => [
  { id: 'casual', name: 'Casual leave', days: 12, whenOver: 'unpaid', people: 14 },
  { id: 'sick', name: 'Sick leave', days: 8, whenOver: 'unpaid', people: 14 },
  { id: 'earned', name: 'Earned leave', days: 15, whenOver: 'refuse', people: 12 },
  { id: 'unpaid', name: 'Leave without pay', days: null, whenOver: 'none', people: 14 },
];
export const permissionPolicy = (): PermissionPolicy => ({ hoursPerMonth: '4', whenOver: 'leave' });

export const components = (): PayComponent[] => ([
  ['BASIC', 'Basic pay', 'earning', false], ['HRA', 'House rent allowance', 'earning', false], ['CONV', 'Conveyance', 'earning', false],
  ['PF', 'Provident fund', 'deduction', true], ['ESI', 'Employee state insurance', 'deduction', true], ['TDS', 'Income tax', 'deduction', true],
  ['ADV', 'Salary advance', 'deduction', false],
] as const).map(([code, name, kind, statutory]) => ({ code, name, kind, statutory, archived: code === 'ADV' }));

const PAY: Record<string, [string, number][]> = {
  'EMP-00011': [['BASIC', 14000], ['HRA', 3000], ['CONV', 1000], ['PF', 1680]],
  'EMP-00002': [['BASIC', 30000], ['HRA', 6000], ['CONV', 2000], ['PF', 1800], ['ADV', 1000]],
  'EMP-00005': [['BASIC', 16500], ['HRA', 3500], ['CONV', 1000], ['PF', 1800]],
  'EMP-00004': [['BASIC', 20000], ['HRA', 4500], ['CONV', 1500], ['PF', 1800], ['TDS', 1320]],
  'EMP-00007': [['BASIC', 15000], ['HRA', 3500], ['CONV', 1000], ['PF', 1800], ['ESI', 540]],
  'EMP-00003': [['BASIC', 18500], ['HRA', 4000], ['CONV', 1500], ['PF', 1800], ['TDS', 1080]],
  'EMP-00006': [['BASIC', 13500], ['HRA', 3000], ['CONV', 1000], ['PF', 150], ['ESI', 100]],
  'EMP-00008': [['BASIC', 12000], ['HRA', 2600], ['CONV', 800], ['PF', 120], ['ESI', 80]],
  'EMP-00010': [['BASIC', 12800], ['HRA', 2800], ['CONV', 900], ['PF', 150], ['ESI', 100]],
  'EMP-00013': [['BASIC', 11200], ['HRA', 2500], ['CONV', 800], ['PF', 120], ['ESI', 80]],
  'EMP-00014': [['BASIC', 12400], ['HRA', 2700], ['CONV', 900], ['PF', 150], ['ESI', 100]],
  'EMP-00001': [['BASIC', 22000], ['HRA', 4500], ['CONV', 1500], ['PF', 250], ['ESI', 150]],
};
export const structures = (): Record<string, PayLine[]> =>
  Object.fromEntries(Object.entries(PAY).map(([id, lines]) => [id, lines.map(([code, amount]) => ({ code, amount, from: '2026-04-01' }))]));

/** Income tax typed in by hand, as in the drawn December run. */
export const HAND_TAX: Record<string, number> = { 'EMP-00011': 1200, 'EMP-00002': 2960, 'EMP-00005': 720 };

export const ON_TIME = {
  '1W': [['Thu', 12], ['Fri', 11], ['Sat', 13], ['Sun', 0], ['Mon', 12], ['Tue', 10]],
  '1M': [['30 Nov', 11], ['7 Dec', 12], ['14 Dec', 12]],
  '3M': [['October', 12], ['November', 11]],
} as const;
