import type { Named } from '@/lib/hr/home-types';
import type { RunType } from '@/lib/hr/payroll-format';
import type { PersonRef } from '@/lib/hr/people';

/**
 * Payroll as the server sends it, as far as more than one page reads it. The website's hooks/use-pay-setup, use-payroll,
 * use-pay-changes, use-employee-pay, use-pay-books and use-payslips. Months are YYYY-MM and days YYYY-MM-DD in the company's time zone.
 * Amounts are text (lib/hr/amounts).
 */

/** Something that is still open. The server writes `text`. `link`: the page of the website where it is put right, null for Pay setup itself. */
export type OpenPoint = { code: string; text: string; link: string | null };
/** What a company enters before the new payroll can start. Only a company with the new payroll has it. */
export type PaySetup = {
  /** One for the whole page, its places and shops included. It goes up with every change. */
  version: number;
  /** From this month on the new payroll makes the runs. Null: it has not been started. */
  firstMonth: string | null;
  /** The month that `missing` is about. */
  month: string;
  missing: OpenPoint[];
  /** False: `missing` does not name everybody whose PF or ESI is not decided, so no page may say that all is done. */
  tellsCovers?: boolean;
  /** For a company that soon has to register for PF or ESI. */
  warnings: string[];
  /** After the start and for the Owner alone: how many people get their old deductions back when the start is taken back. */
  endedPeople: number | null;
  /** For people without a shop. */
  defaultShopId: string | null;
  /** Null: nobody has said it yet. The code and the first day come with a registration. */
  pfRegistered: boolean | null;
  pfCode: string | null;
  pfSince: string | null;
  esiRegistered: boolean | null;
  esiCode: string | null;
  esiSince: string | null;
};

export type StartedSetup = PaySetup & { firstMonth: string };
export const isStarted = (setup: PaySetup): setup is StartedSetup => setup.firstMonth !== null;

export type PartType = 'EARNING' | 'DEDUCTION';
/** What a pay part is, for the new payroll. */
export type PartKind =
  | 'BASIC' | 'DEARNESS' | 'HOUSE_RENT' | 'TRAVEL' | 'COMMISSION' | 'BONUS' | 'SPECIAL' | 'OTHER' | 'BILL_REFUND'
  | 'DAMAGE' | 'HOUSING' | 'AMENITY' | 'WELFARE_LOAN' | 'COOPERATIVE' | 'UNION' | 'OLD_STATUTORY';
export type PartCalc = 'FIXED' | 'PERCENT';
/** How an earning counts for PF and ESI. */
export type WageGroup = 'FULL' | 'ALLOWANCE' | 'NEVER';
/** An earning or a deduction that the pay of somebody can have. In a company without the new payroll it is a component with no kind. */
export type PayPart = {
  id: string;
  code: string;
  name: string;
  type: PartType;
  isStatutory: boolean;
  isActive: boolean;
  /** Null: nobody has set it yet. */
  kind?: PartKind | null;
  wageGroup?: WageGroup | null;
  /** How it is typed for people from now on: an amount, or a percentage of another earning. */
  calc?: PartCalc;
  percentOfId?: string | null;
  /** False: paid in full in a month with unpaid days. Always true for a deduction, which no day changes. */
  reducedForUnpaid?: boolean;
  /** Whether it counts for professional tax, and whether it is taxable pay. Null for a deduction and without a kind. */
  countsForPt?: boolean | null;
  taxable?: boolean | null;
  /** Changes of pay wait and people have it: only the Owner can change its kind, how it is typed and how unpaid days count. */
  onlyOwner?: boolean;
};

export type RunStatus = 'DRAFT' | 'REVIEW' | 'APPROVED' | 'PAID';
/** Of a run that is approved: nobody, some or everybody. */
export type PaidState = 'NONE' | 'PART' | 'ALL';
/** A run in the list of runs, which has both payrolls. A sum is null where the run holds pay that is hidden from this person. */
export type ListedRun = {
  id: string;
  /** SIMPLE: of the payroll of before. FULL: of the new one. */
  method?: 'SIMPLE' | 'FULL';
  periodYear: number;
  periodMonth: number;
  /** The same as YYYY-MM, which this app adds (`withMonth`, lib/hr/payroll-format). */
  month: string;
  status: RunStatus;
  grossTotal?: string | null;
  deductionsTotal?: string | null;
  netTotal?: string | null;
  employeeCount?: number;
  /** People who have a payslip in this run and whose pay was hidden since. */
  hiddenSinceCount?: number;
  /** The day on which the salaries are due. Null for an extra run. Only of the new payroll. */
  payDue?: string | null;
  /** For the people whose pay is hidden. Nobody but the Owner is ever told that it exists. */
  ownerOnly?: boolean;
  type?: RunType;
  /** Of a leaver run: the last working day it was made for. */
  lastDay?: string | null;
  /** Of a leaver or an extra run: who is in it, as far as this person may know. */
  people?: Named[];
  /** Whether the people that this person sees are paid. Without it there are no payments. */
  paid?: PaidState;
};

/** `until`: its last day after the yes, and of pay that is taken out or whose end is lost the one before it. Null: none. CHANGES: another last day, or none. An account only stays. */
export type OtherPay = { pay: string; from: string; until: string | null; effect: 'TAKEN_OUT' | 'STAYS' | 'CHANGES' | 'COMES_BACK' | 'END_LOST' };
/** A change of pay or of an account that counts only once the Owner has said yes. */
export type PayChange = {
  id: string;
  kind: 'PAY_SET' | 'PAY_END' | 'BANK' | 'UPI';
  /** `left`: null for somebody who works here; `on`: the last working day, when it is known. */
  employee: PersonRef & { left: { on: string | null } | null };
  /** The part of the pay. Null for an account. */
  part: string | null;
  /** What holds on that day without the change, in words. For PAY_END the pay that ends. Null once it is refused, but for PAY_END. */
  now: string | null;
  /** What was asked for, in words. Without the account number once it is refused. */
  next: string;
  /** The first day, and for PAY_END the last one. Of a mistake the first day of the pay that is taken out. */
  day: string;
  /** The last day of new pay or of an account, when another one is planned after it. */
  until: string | null;
  /** Other pay of the same part: what a yes today does to it, and what of it stays after that day. */
  others: OtherPay[];
  /** Goes back with the yes. Null for an account. */
  seen: string | null;
  reason: string | null;
  by: string;
  /** A moment, not a day. */
  at: string;
  /** Null: it still waits. */
  refused: { by: string; at: string; reason: string } | null;
};
/** In place of what was saved: it waits for the Owner, and nothing has changed yet. */
export type Waits = { waits: true };
export const isWaiting = (answer: object | null | undefined): answer is Waits => !!answer && 'waits' in answer && answer.waits === true;

/** Of the accounts of a person, for their record: what waits for the Owner, and what the Owner refused lately. */
export type AccountsOfPerson = { changes?: { refused: unknown }[] };
export const hasWaitingAccount = (accounts: AccountsOfPerson | null | undefined) => (accounts?.changes ?? []).some(({ refused }) => !refused);

export type PfKind = 'PF_AND_PENSION' | 'PF_ONLY' | 'OUT';
export type EsiKind = 'IN' | 'UNTIL_PERIOD_END' | 'OUT';
/** What a side pays PF on: at most the limit of the law, or all of the pay that counts. */
export type PfBase = 'CEILING' | 'FULL_PAY';
/**
 * The first month that needs a decision. `cover` null: the server cannot propose anything, so somebody has to say it.
 * `asksBefore`: then its question is whether the person was in before.
 */
export type OpenCover<Kind> = { month: string; cover: Kind | null; until: string | null; why: string; asksBefore: boolean };
/** From its month on until the next one; the first one also holds before it. */
type Decision<Kind> = { month: string; state: 'PAST' | 'CURRENT' | 'COMING'; cover: Kind; reason: string | null; by: string; at: string };
export type PfDecision = Decision<PfKind> & { employeeOn: PfBase; employerOn: PfBase };
/** `until`: exactly with UNTIL_PERIOD_END. */
export type EsiDecision = Decision<EsiKind> & { until: string | null };
/** What somebody has to do about professional tax first. PLACE: on Pay setup. NOT_SAID: say on the page of the opening totals what was taken. */
export type OpenTax = 'PLACE' | 'JOINED_LATER' | 'NO_INCOME' | 'CONFIRM' | 'NOT_SAID';
export type CoverPerson = {
  employee: PersonRef;
  version: number;
  mayDecide: boolean;
  /** Only for the Owner, about somebody whose pay they have hidden: no run of HR holds this person. */
  isPayHidden?: true;
  pay: string | null;
  wages: string | null;
  hours: number | null;
  pf: { now: PfKind | null; open: OpenCover<PfKind> | null } | null;
  esi: { now: EsiKind | null; until: string | null; open: OpenCover<EsiKind> | null } | null;
  /**
   * The half-year, by its first day, whose professional tax somebody has to decide about. `amount`: whole rupees that can be accepted;
   * null: nothing. `notBefore`: a later month that stays then. `link`: where it is put right; null: on the page Salary.
   * `asksOwner`: only the Owner chooses it, and somebody else reads this.
   */
  tax?: { halfYear: string; open: OpenTax; amount: number | null; notBefore: string | null; why: string; link: string | null; asksOwner?: boolean } | null;
};
/** `open`: how many people wait for a decision; 0 also for whoever is not told about them. `tellsEsi`: false for everybody but the Owner and HR. */
export type Covers = { month: string; people: CoverPerson[]; open: number; tellsEsi: boolean };

/** How a salary was paid, or something that was owed. */
export type PaidHow = 'BANK' | 'UPI' | 'CHEQUE' | 'CASH';
/** The accounts of the books that money can leave and come back to. `inUse`: the books are active, and `startsOn` is their first day. */
export type MoneyAccounts = { inUse: boolean; startsOn: string | null; accounts: { id: string; name: string; kind: 'BANK' | 'CASH' }[]; suggested: Partial<Record<PaidHow, string>> };

export type PayReport = 'salary-register' | 'cost-by-shop';

/** The PDF. LATE: it was tried several times, and the server goes on trying. The last two say what has to be put right first. */
export type PayslipFile = 'READY' | 'MAKING' | 'LATE' | 'STORAGE_FULL' | 'NO_SUBSCRIPTION';
/** How a payslip of a run stands. `released`: null when it is not given out, or was taken back. `version`: 0 when it never was. */
export type PayslipRelease = { released: string | null; version: number; file: PayslipFile | null; opened: string | null };
export type PayslipVersion = {
  version: number;
  payslipId: string;
  releasedAt: string;
  releasedBy: string;
  /** When the person opened it first in the app. */
  openedAt: string | null;
  takenBackAt: string | null;
  file: PayslipFile;
};
/** `versions`: the newest first. */
export type EmployeePayslip = { month: string; runId: string; type: RunType; versions: PayslipVersion[] };
/** `email`: the address of the record. */
export type EmployeePayslips = { email: string | null; payslips: EmployeePayslip[] };
