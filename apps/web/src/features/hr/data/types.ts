export type EmployeeStatus = 'active' | 'notice' | 'archived';
export type AppAccess = 'using' | 'invited' | 'not-invited';

export type EmployeeForm = {
  name: string;
  email: string;
  phone: string;
  birthDate: string;
  emergencyContact: string;
  address: string;
  department: string;
  designation: string;
  employmentType: string;
  shopId: string;
  reportsTo: string;
  status: EmployeeStatus;
  joined: string;
  payBasis: string;
  basicPay: string;
  accountHolder: string;
  accountNumber: string;
  ifsc: string;
  upi: string;
};
export type Employee = EmployeeForm & { id: string; access: AppAccess; shiftId: string };

export type Shift = { id: string; name: string; starts: string; ends: string };
export type Holiday = { id: string; date: string; name: string; appliesTo: string };
export type ShopRule = 'flag' | 'refuse';
export type Shop = { id: string; name: string; latitude: string; longitude: string; radius: number; outside: ShopRule; noLocation: ShopRule };

export type AttendanceStatus = 'present' | 'late' | 'absent' | 'leave';
export type AttendanceFlag = 'outside' | 'sent-late' | 'no-location';
export type Evidence = { phoneTime: string; location: string; accuracy: string };
export type AttendanceRow = {
  employeeId: string;
  shopId: string;
  name: string;
  designation: string;
  shift: Shift;
  status: AttendanceStatus;
  in: string | null;
  out: string | null;
  flag: AttendanceFlag | null;
  evidence: Evidence | null;
  byHand: { by: string; reason: string } | null;
};
/** P present, L late, A absent, V leave, H holiday, W week off, R needs review, a dot for a day that has not come. */
export type DayCode = 'P' | 'L' | 'A' | 'V' | 'H' | 'W' | 'R' | '.';
export type MonthRow = { employeeId: string; shopId: string; name: string; days: DayCode[] };
export type MonthLock = { by: string; at: string };
export type AttendanceMonth = { month: string; rows: MonthRow[]; lock: MonthLock | null; review: { employeeId: string; name: string; date: string }[] };

export type RosterCell = { kind: 'shift' | 'holiday' | 'leave' | 'week-off'; label: string };
export type RosterRow = { employeeId: string; shopId: string; name: string; cells: RosterCell[] };

export type RequestStatus = 'waiting' | 'approved' | 'rejected' | 'cancelled';
type RequestBase = { id: string; employeeId: string; name: string; status: RequestStatus; decidedBy: string | null; sentAt: string; comment?: string };
export type LeaveRequest = RequestBase & { kind: 'leave'; type: string; from: string; to: string; days: number };
export type PermissionRequest = RequestBase & { kind: 'permission'; date: string; from: string; to: string };
export type CorrectionRequest = RequestBase & { kind: 'correction'; date: string; what: string; time: string };
export type HrRequest = LeaveRequest | PermissionRequest | CorrectionRequest;
export type RequestKind = HrRequest['kind'];
export type Fact = { label: string; value: string };
/** What the approver sees before deciding. */
export type RequestFacts = { request: HrRequest; effect: Fact[]; context: Fact[] };

export type OverLimit = 'unpaid' | 'refuse' | 'none';
export type LeaveType = { id: string; name: string; days: number | null; whenOver: OverLimit; people: number };
export type PermissionPolicy = { hoursPerMonth: string; whenOver: 'leave' | 'refuse' };

export type LineKind = 'earning' | 'deduction';
export type PayComponent = { code: string; name: string; kind: LineKind; statutory: boolean; archived: boolean };
export type PayLine = { code: string; amount: number; from: string };
export type PayslipLine = { name: string; kind: LineKind; amount: number; byHand: boolean };
export type Payslip = { employeeId: string; name: string; lines: PayslipLine[]; gross: number; deductions: number; net: number };
export type RunStatus = 'draft' | 'review' | 'approved' | 'paid';
export type PayrollRun = {
  month: string;
  status: RunStatus;
  note: string;
  payslips: Payslip[];
  /** People the server left out because they have no pay structure. */
  skipped: string[];
  approved: { by: string; at: string } | null;
  paid: { on: string; reference: string } | null;
  totals: { staff: number; gross: number; deductions: number; net: number; lines: number };
};

export type PartId = 'attendance' | 'leave' | 'statutory';
export type HrPart = { id: PartId; name: string; about: string; on: boolean; checks: { ok: boolean; text: string }[] };

export type Dashboard = {
  today: string;
  shop: string;
  attendanceOn: boolean;
  roster: number;
  present: number;
  waiting: number;
  oldestWaiting: string | null;
  onNotice: number;
  flagged: number;
  unlockedMonth: { month: string; review: number } | null;
  payroll: { month: string; state: string };
  away: { employeeId: string; name: string; text: string }[];
  access: Record<AppAccess, number>;
  onTime: Record<'1W' | '1M' | '3M', { label: string; value: number; now?: boolean }[]>;
};

/** `today` and `now` are the server’s, in the company’s time zone; pages never read the browser’s clock. */
export type Me = { name: string; firstName: string; company: string; canApprovePayroll: boolean; today: string; now: string };
