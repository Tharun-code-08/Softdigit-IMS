/**
 * What the company owes to the state for the pay of the approved runs, as the server sends it. The website's hooks/use-dues. Months are
 * YYYY-MM and days YYYY-MM-DD. Amounts are text (lib/hr/amounts).
 */

export type DueKind = 'PF' | 'ESI' | 'PROFESSIONAL_TAX' | 'WELFARE_FUND' | 'INCOME_TAX';
export type DueState = 'OPEN' | 'PART' | 'PAID' | 'LATE';
/** MONTH: for people who are in no approved return yet. ARREARS: what came on top for the others. */
export type DueFileKind = 'MONTH' | 'ARREARS';

export type DuePayment = {
  id: string;
  paidOn: string;
  amount: string;
  interest: string;
  fee: string;
  challan: string;
  by: string;
  at: string;
  takenBack: { by: string; at: string; reason: string } | null;
  /** In the books, that the money left. Null: it made no entry. An older server leaves it out. */
  account?: string | null;
  /** A newer one stands in the books and has to be taken back first. */
  newerFirst?: boolean;
  /** So much of it is tax that no salary took, and stays open in the books. */
  staysOpen?: string | null;
};
/** `ownerOnly`: of the people whom only the Owner sees. `people`: null for others than the Owner when the file is from before a pay was hidden. */
export type DueFile = { id: string; what: DueFileKind; ownerOnly: boolean; people: number | null; by: string; at: string; approvedOn: string | null };
export type OpenFile = Pick<DueFile, 'what' | 'ownerOnly'> & { people: number };

/** `placeId`, `place` and `dueOn`: only of professional tax, where each place is paid to its own office. */
export type DueLine = { name: string; amount: string; placeId?: string | null; place?: string | null; dueOn?: string | null };
/**
 * `notThere`: runs without an entry owe `notBooked` of what is open. `noPay`: so much of what is open is tax that no salary took.
 * `mustKnow`: what the Owner has to confirm before a payment.
 */
export type DueInBooks = { notThere: boolean; notBooked: string; noPay: string; mustKnow: string | null };

export type Due = {
  /** Such as PF-2027-01. */
  id: string;
  kind: DueKind;
  /** The salary month. Of professional tax the first month of the half-year, of the welfare fund the one whose pay it is taken from, of income tax the one in which the pay was paid. */
  month: string;
  dueOn: string | null;
  dueByLaw: string | null;
  movedReason: string | null;
  version: number;
  /** The run of the month was sent back: nothing is owed until it is approved again. What was paid or filed is still here. */
  waits: boolean;
  /** People of the month in the Owner's run. For others than the Owner they are in no number here. */
  inOwnersRun: number;
  amount: string;
  lines: DueLine[];
  /** These three are null for others than the Owner while somebody is in the Owner's run, and for a payment from before a pay was hidden. */
  paid: string | null;
  /** Null too while the due waits. */
  state: DueState | null;
  payments: DuePayment[] | null;
  /** Only for the Owner: a payment has to say whether it holds pay that only they see. An older server leaves it out. */
  asksWhose?: boolean;
  /** Null while the books are not in use, and where the payments are. */
  books?: DueInBooks | null;
  /** Only for the half-year in which the new payroll began: professional tax that was taken before this month is not in the amount. */
  takenBefore?: string | null;
  openFiles: OpenFile[];
  files: DueFile[];
};

/** `name`: as it is in the text. Null when it is about the whole file. */
export type PfFinding = { code: string; employeeId: string | null; name: string | null; text: string };
export type FileCheck = { people: number; stops: PfFinding[]; warnings: PfFinding[] };

/** A list is no official form, so it is there as a table only. */
export type TableFormat = 'xlsx' | 'csv';
