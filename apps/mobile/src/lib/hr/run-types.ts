import type { ListedRun, PaidHow, PaidState, PartType, PayslipRelease, WageGroup } from '@/lib/hr/pay-types';
import type { PersonRef } from '@/lib/hr/people';

/**
 * A payroll run with its payslips, its check and its payments, as the server sends them. The website's hooks/use-payroll and
 * use-run-payments. Amounts are text. Months are YYYY-MM and days YYYY-MM-DD; what ends in `At` is a moment.
 */

/** What somebody may do with a run now. The server lists it with the run. */
export type RunAction = 'generate' | 'review' | 'approve' | 'return' | 'pay' | 'release';
/** Somebody named by a run. */
type RunPerson = { employeeId: string; name: string; employeeCode: string };
/** Somebody whose earnings leave some of their days of the month without pay. */
export type PayGap = RunPerson & { unpaidDays: number };

/** What a run of either payroll has. `month` is added by this app, as in the list of runs. */
type Run = Omit<ListedRun, 'method'> & {
  paymentReference?: string | null;
  /** The day the money left. It can come with a time after it. */
  paymentDate?: string | null;
  returnReason?: string | null;
  returnedAt?: string | null;
  payGaps?: PayGap[];
  /** People of this month whose pay only the Owner sees, and who are not in the payslips. */
  ownerOnlyCount?: number;
  /** Building it now would give other payslips. Only ever true in a draft and in review. */
  outOfDate?: boolean;
  /** The server asks whoever approves a run that is out of date whether they know it. An older one leaves this out, and refuses the answer. */
  asksOutOfDate?: boolean;
  /** When it was sent for review. An approval names it, so that another review is never approved by mistake. */
  reviewedAt?: string | null;
  actions?: RunAction[];
};

type Amounts = { gross: string; deductions: string; net: string };
type PayslipOf<Line> = Amounts & { id: string; employeeId: string; employee: PersonRef; lines: Line[] };
type LineOf = { id: string; name: string; type: PartType; amount: string };

/** `isManual`: typed by somebody. Kept when the payslips are built again, and the only kind that can be taken out. */
export type OldPayslipLine = LineOf & { isManual: boolean };
export type OldPayslip = PayslipOf<OldPayslipLine>;
/** Somebody who was employed in the month and gets no payslip. */
export type NotCalculated = RunPerson & { reason: 'NO_PAY_LINES' | 'HOURLY' | 'LEFT_WITHOUT_LAST_DAY' | 'LAST_DAY_IN_PAST' };
/** A run of the payroll of before. The server leaves `method` out. */
export type OldRun = Run & { method?: 'SIMPLE'; notCalculated?: NotCalculated[] | null; payslips?: OldPayslip[] };

type AmountOfDays = { from: string; to: string; amount: string };
/** Behind the pay of a month whose days come from attendance. `isCapped`: less was cut than day by day. `isAbsent`: on every working day. */
export type ClosedMonth = { divisor: number; cutMinutes: number; isCapped: boolean; isAbsent: boolean };
/** The parts of the pay in a difference. They add up to it, so one of them can be below 0. */
export type LinePart = { componentId: string | null; name: string; amount: string };
/** The numbers that a line was worked out with, as they were then. Where one is null, this person may not know it. */
export type LineDetail =
  | { of: 'MONTH'; amounts: AmountOfDays[]; monthDays: number; employed: { from: string; to: string }; unpaidDays: string; reduced: boolean; closed?: ClosedMonth }
  /** `rate`: the average an hour. `freeDayHours`: so many hours a free day counts. */
  | { of: 'HOURS'; amounts: AmountOfDays[]; employed: { from: string; to: string }; hours: string; freeDays: string; freeDayHours: number; rate: string; closed?: true }
  /** A weekly day off of the month before, whose week ended in this one. */
  | { of: 'DAY_OFF'; date: string; hours: string; rate: string }
  /** `pay`: the earnings per month. `rate`: those per hour. */
  | { of: 'EXTRA'; pay: string; rate: string; hours: string; extraHours: string; closed?: true }
  | { of: 'HOLIDAY'; dayPay: string; days: string }
  /** `before`: what other runs took for the same month. */
  | { of: 'PF'; percent: number; wages: string | null; on: 'WAGES' | 'CEILING' | 'FULL_PAY'; before?: string | null }
  | { of: 'ESI'; percent: number; wages: string | null; before?: string | null }
  /** `halfYear`: its first day. `income`: of half of the tax year before. `amount`: of the whole half-year. `taken`: before this month. */
  | { of: 'PROFESSIONAL_TAX'; halfYear: string; place: { id: string; name: string }; income: number | null; amount: number | null; taken: string | null; chosen: boolean }
  | { of: 'PF_MISSED'; month: string; wages: string; employee: string; pension: string; employer: string; insurance: string; paidBy: 'COMPANY' | 'EMPLOYEE'; consent: string | null }
  /** A deduction that did not fit whole into so many percent of the pay. `percent` null: this run takes no such deduction. */
  | { of: 'CUT'; asked: string; left: string; percent: number | null }
  /** Unused leave. `from` and `to` null: the last month before those that count. */
  | { of: 'LEAVE'; days: string; pay: string; worked: string; from: string | null; to: string | null }
  | { of: 'OWED'; month: string; open: string; left: string }
  | { of: 'ARREARS'; should: string | null; paid: string | null; givenUp: string; counts: string; parts: readonly LinePart[]; withOwners: boolean }
  /** `open`: before this payslip. `asked`: what was planned. `left`: after it. */
  | { of: 'ADVANCE'; givenOn: string; open: string; asked: string; left: string }
  | { of: 'OVERPAID'; month: string; open: string; left: string; found: boolean; parts: readonly LinePart[] };

export type PayslipLine = LineOf & {
  /** What the line is. Of these only WELFARE_FUND has words of its own. */
  kind: string;
  /** From the pay, by a rule, typed for the month, left over from an earlier one, or for an earlier month that was paid too little. */
  source: 'PAY' | 'RULE' | 'INPUT' | 'OWED' | 'ARREARS';
  /** The earlier month. Only with the source ARREARS. */
  month?: string | null;
  /** How an earning counted for PF and ESI. Null for a deduction. */
  wageGroup?: WageGroup | null;
  /** Why it was typed. */
  reason: string | null;
  detail: LineDetail | null;
};
/** What the company pays on top of the pay. */
export type CompanyPart = { pf: string; pension: string; insurance: string; esi: string; welfareFund?: string; missedPf: string; total: string };
/** What counts for PF and ESI: `above` is the part of the allowances above `percent` of both. */
export type CountedWages = { full: string; allowance: string; percent: number; above: string; counted: string };
/** Something to look at on a payslip. `link`: an address of the website. */
export type PayslipNote = { code: string; text: string; link: string };
export type PayslipFacts = { designation: string | null; department: string | null; shop: string | null; days: { month: number; employed: number; unpaid: string; /** Null for somebody who is paid per month only. */ hours: string | null } };
export type FullPayslip = PayslipOf<PayslipLine> & {
  /** Somebody can have one for an earlier month beside that of the run. */
  month?: string;
  /** Whether it has the normal pay of that month, and not only what settles earlier ones. */
  holdsMonth?: boolean;
  employer?: CompanyPart | null;
  wages?: CountedWages | null;
  /** Of now, and only in a draft and in review. */
  notes?: PayslipNote[];
  /** Null: nothing to compare it with. */
  lastMonthNet?: string | null;
  /** Why the net pay is another one, in words, the biggest difference first. */
  causes?: string[];
  facts?: PayslipFacts | null;
  /** How it was given out, once the run is approved. */
  release?: PayslipRelease;
};
/** Somebody without a payslip: why, and the page of the website where it is put right. */
export type OpenPerson = RunPerson & { reason: string; text: string; link: string };
/** Where a run stands in the books. `mustKnow`: whose pay can be read there. Only whoever may approve the run is told. */
export type RunBooks = { state: 'NOT_IN_USE' | 'BEFORE_START' | 'WILL_BOOK' | 'BOOKED' | 'NO_ENTRY' | 'NOTHING'; day: string; mustKnow: string | null; /** Without an entry: nobody was paid yet, so sending the run back and approving it again makes one. */ mayApproveAgain?: boolean };
/** A run of the new payroll. A sum is null where the run holds pay that is hidden from this person. */
export type FullRun = Run & {
  method: 'FULL';
  notCalculated?: OpenPerson[] | null;
  /** Another one after every calculation that changes a payslip. */
  calculation?: string | null;
  books?: RunBooks;
  /** Only in the Owner's own run: what to know before it is sent for review or back. */
  warning?: string | null;
  /** In review: why this person may not approve it. */
  cannotApprove?: string | null;
  payslips: FullPayslip[];
  /** People whose month another run has. Only those whom this person may know of. */
  elsewhere?: { id: string; name: string; runId: string }[];
  /** All payslips together, with the admin charge for PF. */
  employer?: (CompanyPart & { pfAdmin: string }) | null;
};
export type PayrollRun = OldRun | FullRun;
export const isFullRun = (run: PayrollRun): run is FullRun => run.method === 'FULL';

/** One point of the check of a run. The hash is another one as soon as anything about the point is. */
export type Finding = { code: string; /** Null for a point about the company. */ employeeId: string | null; name: string | null; text: string; /** An address of the website. */ link: string | null; hash: string };
export type RunCheck = {
  /** Which payslips and which review it is about, as in the run. */
  calculation: string | null;
  reviewedAt: string | null;
  upToDate: boolean;
  mustFix: Finding[];
  lookAt: Finding[];
  /** The review of the payroll before this one, and whose pay was changed after it. An older server also names whose pay was changed after the review of this run. */
  since: string | null;
  salaryChanged: { id: string; name: string }[];
  /** Whose pay was changed after the review of this run, so it is not in its numbers. An older server leaves it out. */
  changedAfterReview?: { id: string; name: string }[];
  /** The month with whose payslips these were compared. Null: it has no finished run. */
  comparedWith: string | null;
  /** How many people have a bank or ID number that could not be read. */
  unread: number;
};

/** SENT: the bank has it, or may have it, and has not said what became of it. CAME_BACK and MISTAKE are followed by a new payment. */
export type PaymentState = 'OPEN' | 'HELD' | 'SENT' | 'PAID' | 'CAME_BACK' | 'MISTAKE';
/** `ending`: the last digits. Null without the right to see them. */
export type PaymentAccount = { id: string; holder: string | null; ending: string | null; ifsc: string | null };
/** What one person gets from an approved run. */
export type RunPayment = {
  id: string;
  employee: PersonRef;
  amount: string;
  state: PaymentState;
  /** Whether whoever is signed in may record, hold, release or undo it. */
  mayChange: boolean;
  /** Whether it may go into a bank file that whoever is signed in makes. */
  mayPutInFile: boolean;
  /** The payment of whoever is signed in. */
  isOwn: boolean;
  /** Recording it gives out a payslip of the person. */
  givesPayslip?: boolean;
  /** The pay of the person is hidden. Only the Owner is told. */
  isHidden: boolean;
  how: PaidHow | null;
  paidOn: string | null;
  reference: string | null;
  undoneOn: string | null;
  /** Only for the Owner and HR. */
  reason: string | null;
  /** It has an entry in the books. */
  inBooks?: boolean;
  /** The newest instruction to a connected bank about it. */
  bank?: { status: 'QUEUED' | 'SENDING' | 'AT_BANK' | 'AWAITING_APPROVAL' | 'PAID' | 'REJECTED' | 'RETURNED'; message: string | null; at: string } | null;
  /** The bank file that it stands in, or was paid by. */
  fileId: string | null;
  /** Every file that holds this person, also one that does not pay them any more: it can still be uploaded. */
  inFiles: string[];
  /** Of an open payment: that of its file. Of one that was made: the one used. Null without either, and without the right to see it. */
  account: PaymentAccount | null;
  /** Of an open payment: the one that counts today, to which a new file pays. */
  accountNow: PaymentAccount | null;
  upi: string | null;
  /** Why the person cannot stand in a new bank file, with the account of today. */
  problem: string | null;
  /** What is another one about the account than somebody may think. */
  other: string | null;
};
/** One that was made. The server keeps no copy. */
export type PaymentFile = {
  id: string;
  /** Counted apart for the files of the Owner alone. */
  no: number;
  own: boolean;
  format: string;
  /** This and the total are null when somebody stood in it whom this person may not see. */
  people: number | null;
  total: string | null;
  /** How many of its people it does not pay any more, of those whom this person sees. */
  gone: number;
  by: string;
  at: string;
};
export type RunPayments = {
  /** False: the run was approved before there were payments. */
  made: boolean;
  /** Part of the run is with the Owner. */
  withOwner: boolean;
  /** Of the people that this person sees. */
  paid: PaidState;
  mayRecord: boolean;
  mayMakeFile: boolean;
  seesAccounts: boolean;
  payments: RunPayment[];
  /** Whose payslips have still to be given out although no payment does it any more. */
  payslipsLeft?: PersonRef[];
  /** The newest first. */
  files: PaymentFile[];
};
