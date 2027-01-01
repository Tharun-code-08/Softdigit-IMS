import { WAYS } from '@/lib/hr/check-in-text';
import { formatDate, formatMonth } from '@/lib/hr/dates';
import { lengthText } from '@/lib/hr/day-text';
import { DOCUMENT_KINDS } from '@/lib/hr/document-text';
import { DUE_KINDS, halfYearText } from '@/lib/hr/due-text';
import { RELATIVES } from '@/lib/hr/employee-status';
import type { HrHistoryLine } from '@/lib/hr/history-types';
import { LEAVING_KINDS, LEGAL_GROUPS } from '@/lib/hr/job-text';
import { CREDITS, forWhomText, JOINING, LEAVE_KINDS, PARTS } from '@/lib/hr/leave-text';
import { HOW as HOW_BACK } from '@/lib/hr/owed-text';
import { PART_CALCS, PART_KINDS, WAGE_GROUPS } from '@/lib/hr/pay-part-text';
import { PLACE_KINDS } from '@/lib/hr/pay-setup-text';
import { HOW as HOW_PAID } from '@/lib/hr/payment-text';
import { rupees } from '@/lib/hr/payroll-format';
import { capital, ESI_WORDS, PF_BASES, PF_WORDS } from '@/lib/hr/salary-text';
import { DAYS_CHOICES, DECIDES_CHOICES, FACE_CHOICES, FORGOTTEN_CHOICES, LEAVE_YEAR_STARTS, NEW_PHONE_CHOICES, NOT_ENOUGH_CHOICES, ONE_DAY_CHOICES, SETTINGS } from '@/lib/hr/settings-text';
import { STATES } from '@/lib/hr/state-names';

/** Every word of the change history. The website's features/hr/history/history-text: history-words.test.ts keeps the two in step. */

const ACTIONS: Record<string, string> = {
  EMPLOYEE_ADDED: 'Employee added',
  EMPLOYEE_CHANGED: 'Details changed',
  JOB_CHANGED: 'Job changed',
  JOB_CHANGE_TAKEN_BACK: 'Coming job change taken back',
  LAST_DAY_SET: 'Last day entered',
  LAST_DAY_TAKEN_BACK: 'Last day taken back',
  NUMBER_SHOWN: 'Full number shown',
  BANK_ACCOUNT_SET: 'Bank account entered',
  BANK_ACCOUNT_TAKEN_BACK: 'Coming bank account taken back',
  BANK_CHANGE_ASKED: 'Bank account waits for the Owner',
  BANK_CHANGE_REFUSED: 'Bank account refused by the Owner',
  BANK_CHANGE_TAKEN_BACK: 'Bank account that was waiting taken back',
  STAFF_EXPORTED: 'Joiners and leavers exported',
  DOCUMENT_ADDED: 'Document added',
  DOCUMENT_OPENED: 'Document opened',
  DOCUMENT_DELETED: 'Document deleted',
  LOGIN_INVITED: 'Invited to the phone app',
  LOGIN_NUMBER_CORRECTED: 'Mobile number of the login corrected',
  LOGIN_INVITATION_CANCELLED: 'Invitation cancelled',
  LOGIN_CODE_SHOWN: 'One-time code shown',
  LOGIN_JOINED: 'Joined the phone app',
  LOGIN_CODE_USED: 'Signed in with a one-time code',
  LOGIN_BLOCKED: 'Login blocked',
  LOGIN_UNBLOCKED: 'Login unblocked',
  LOGIN_RESET: 'Login reset',
  LOGIN_CLOSED: 'Login closed after the last day',
  LOGIN_OPENED_AGAIN: 'Login open again',
  PHONE_NEW: 'New phone used',
  PHONE_APPROVED: 'Phone approved',
  PHONE_SIGNED_OUT: 'Phone signed out',
  PAY_SET: 'Pay line set',
  PAY_ENDED: 'Pay line ended',
  PAY_TAKEN_OUT: 'Pay line taken out',
  PAY_CHANGE_ASKED: 'Pay change waits for the Owner',
  PAY_CHANGE_REFUSED: 'Pay change refused by the Owner',
  PAY_OPENING_SET: 'Opening totals entered',
  PAY_HIDDEN: 'Pay hidden: only the Owner sees it',
  PAY_SHOWN: 'Pay shown again',
  COMPONENT_CHANGED: 'Salary component changed',
  PAY_PART_ADDED: 'Pay part added',
  PAY_SETUP_CHANGED: 'Pay setup changed',
  PAY_ACCOUNT_SET: 'Account in the books chosen',
  PAY_PLACE_ADDED: 'Place for professional tax added',
  PAY_PLACE_REMOVED: 'Place for professional tax removed',
  PAY_PLACE_CONFIRMED: 'Professional tax of a place confirmed',
  PAY_SHOP_PLACE_SET: 'Place of a shop set',
  PAY_PF_SET: 'PF decided',
  PAY_ESI_SET: 'ESI decided',
  PAY_TAX_SET: 'Professional tax decided',
  PAY_TAX_LEFT: 'Professional tax left to the Owner',
  PAY_ADVANCE_GIVEN: 'Advance given',
  PAY_ADVANCE_CHANGED: 'Plan of an advance changed',
  PAY_OWED_PAID_BACK: 'Paid back outside payroll',
  PAY_OWED_CLOSED: 'Debt closed',
  PAY_OWED_TAKEN_BACK: 'Payment or closing of a debt taken back',
  PERSON_FACTS_SET: 'Facts for PF, ESI and tax changed',
  PAYROLL_STARTED: 'New payroll started',
  PAYROLL_START_TAKEN_BACK: 'Start of the new payroll taken back',
  PAY_INPUT_ADDED: 'Typed for a month',
  PAY_INPUT_TAKEN_OUT: 'Taken out of a month',
  PAYMENT_SENT: 'Salary sent to the bank',
  PAYMENT_BANK_REFUSED: 'The bank did not pay a salary',
  PAYMENT_NOT_PAID: 'Salary entered as not paid by the bank',
  PAYMENT_BANK_RETURNED: 'The bank gave a salary back',
  PAYMENT_BANK_CHECK: 'Salary to compare with the bank statement',
  PAYMENT_PAID: 'Salary paid',
  PAYMENT_HELD: 'Salary held',
  PAYMENT_RELEASED: 'Held salary released',
  PAYMENT_CAME_BACK: 'Payment of a salary came back',
  PAYMENT_MISTAKE: 'Payment of a salary recorded by mistake',
  PAYMENT_FILE_MADE: 'Bank file made',
  PAYSLIP_LINE_ADDED: 'Line added to a payslip',
  PAYSLIP_LINE_REMOVED: 'Line removed from a payslip',
  PAYSLIP_RELEASED: 'Payslip released',
  PAYSLIP_TAKEN_BACK: 'Payslip taken back',
  PAYSLIP_DOWNLOADED: 'Payslip downloaded',
  PAYSLIP_EMAILED: 'Payslip sent by email',
  PAY_DUE_MOVED: 'Last day of a due changed',
  PAY_DUE_PAID: 'Payment of a due entered',
  PAY_DUE_PAYMENT_TAKEN_BACK: 'Payment of a due taken back',
  PAY_DUE_FILE_MADE: 'File for PF made',
  PAY_DUE_FILE_APPROVED: 'Approval of a return for PF',
  PAY_DUE_LIST_MADE: 'List for a due made',
  PAY_REPORT_EXPORTED: 'Report about pay exported',
  RUN_MADE: 'Leaver or extra run started',
  RUN_REVIEW: 'Payroll run sent for review',
  RUN_APPROVED: 'Payroll run approved',
  RUN_RETURNED: 'Payroll run sent back',
  RUN_PAID: 'Payroll run paid',
  RUN_EXPORTED: 'Salaries exported',
  RUN_DELETED: 'Draft of a payroll run deleted',
  HR_INVITED: 'Invited to work for HR',
  HR_INVITATION_CANCELLED: 'Invitation to work for HR cancelled',
  HR_JOINED: 'Joined to work for HR',
  HR_GIVEN: 'HR role given',
  HR_TAKEN: 'HR role taken away',
  SALARIES_ALLOWED: 'Allowed to see salaries',
  SALARIES_REFUSED: 'Not allowed to see salaries',
  SHOP_RULES_CHANGED: 'Check-in rules of a shop changed',
  SHIFT_ADDED: 'Shift added',
  SHIFT_RENAMED: 'Shift renamed',
  SHIFT_TIMES_CHANGED: 'Times of a shift changed',
  SHIFT_CHANGE_TAKEN_BACK: 'Coming change of a shift taken back',
  SHIFT_ARCHIVED: 'Shift archived',
  SHIFT_RESTORED: 'Shift restored',
  HOLIDAY_ADDED: 'Holiday added',
  HOLIDAY_CHANGED: 'Holiday changed',
  HOLIDAY_REMOVED: 'Holiday removed',
  USUAL_SHIFT_SET: 'Usual shift set',
  USUAL_SHIFT_TAKEN_BACK: 'Coming usual shift taken back',
  ROSTER_DAYS_CHANGED: 'Days on the roster changed',
  CHECK_IN_RULE_SET: 'Way of checking in set',
  CHECK_IN_RULE_TAKEN_BACK: 'Coming way of checking in taken back',
  CHECK_INS_ACCEPTED: 'Check-in or check-out accepted',
  CHECK_INS_REJECTED: 'Check-in or check-out rejected',
  DAY_ENDS_CONFIRMED: 'Automatic end of the day confirmed',
  DAYS_CORRECTED: 'Attendance corrected',
  CORRECTION_UNDONE: 'Correction of attendance undone',
  CORRECTION_KEPT: 'Correction of attendance kept',
  DAY_KEPT: 'Day kept as it is',
  EXTRA_TIME_CONFIRMED: 'Extra time confirmed',
  HOLIDAY_WORK_SET: 'Choice for work on a holiday entered',
  HOLIDAY_WORK_TAKEN_BACK: 'Choice for work on a holiday taken back',
  FACE_REGISTERED: 'Face registered',
  FACE_CONFIRMED: 'Registered face confirmed',
  FACE_ASKED_AGAIN: 'New picture of the face asked for',
  REQUEST_APPROVED: 'Correction request approved',
  REQUEST_REJECTED: 'Correction request rejected',
  SETTING_SET: 'Setting changed',
  SETTING_TAKEN_BACK: 'Coming setting taken back',
  DEPARTMENT_ADDED: 'Department added',
  DEPARTMENT_CHANGED: 'Department changed',
  NOTICE_PUBLISHED: 'Privacy notice published',
  NOTICE_TAKEN_BACK: 'Coming privacy notice taken back',
  NOTICE_ON_PAPER: 'Privacy notice read on paper',
  BANK_YES_ON_PAPER: 'Yes for the bank account on paper',
  BANK_YES_ENDED: 'Yes for the bank account ended',
  LEAVE_TYPE_ADDED: 'Leave type added',
  LEAVE_TYPE_CHANGED: 'Leave type changed',
  LEAVE_TYPE_ARCHIVED: 'Leave type archived',
  LEAVE_OPENING_SET: 'Opening balance of leave entered',
  LEAVE_DAYS_ADJUSTED: 'Days of leave added or taken by hand',
  LEAVE_FILED: 'Request for leave sent for the person',
  LEAVE_APPROVED: 'Leave approved',
  LEAVE_REJECTED: 'Leave rejected',
  LEAVE_RECORDED: 'Leave recorded',
  LEAVE_CHANGED: 'Leave changed',
  LEAVE_CANCELLED: 'Leave cancelled',
  LEAVE_PAID_OUT: 'Unused leave paid out',
  LEAVE_COUNTED_AGAIN: 'Leave counted again',
  LEAVE_YEAR_CONFIRMED: 'Leave year confirmed',
  MONTH_LOCKED: 'Month closed',
  MONTH_REOPENED: 'Month opened again',
  PAID_DAY_CHANGED: 'Paid day changed',
  PAID_DAY_TAKEN_BACK: 'Change of a paid day taken back',
  LOCKED_DAY_KEPT: 'Closed day kept as it was',
  PERMISSION_FILED: 'Request for permission sent for the person',
  PERMISSION_APPROVED: 'Permission approved',
  PERMISSION_REJECTED: 'Permission rejected',
  PERMISSION_RECORDED: 'Permission recorded',
  PERMISSION_CHANGED: 'Permission changed',
  PERMISSION_CANCELLED: 'Permission cancelled',
  PERMISSION_COUNTED_AGAIN: 'Permission counted again',
};

/** Who works for HR and sees salaries. Their one change names the person; the two about an invitation name its email. */
const RIGHTS = new Set(['HR_JOINED', 'HR_GIVEN', 'HR_TAKEN', 'SALARIES_ALLOWED', 'SALARIES_REFUSED']);

const FIELDS: Record<string, string> = {
  employeeCode: 'Employee number', name: 'Name', email: 'Email', phone: 'Phone', dateOfBirth: 'Date of birth', gender: 'Gender',
  fatherOrHusbandName: 'Name of the father or husband', fatherOrHusband: 'Father or husband',
  address: 'Address', emergencyContact: 'Emergency contact', departmentId: 'Department', designation: 'Designation', employmentType: 'Employment type',
  joiningDate: 'Joining date', exitDate: 'Last working day', status: 'Status', reportsToId: 'Reports to', shopId: 'Work location', userId: 'Linked login',
  payType: 'Pay basis', basicSalary: 'Basic pay', bankAccountName: 'Bank account holder', bankAccountNumber: 'Account number', bankIfsc: 'IFSC code',
  upiId: 'UPI id', panNumber: 'PAN', uanNumber: 'PF number (UAN)', esiNumber: 'ESI number', aadhaarLast4: 'Aadhaar, last four digits',
  idProofType: 'ID type', idProofNumber: 'ID number', notes: 'Notes', isActive: 'Record',
  shop: 'Shop', latitude: 'Latitude', longitude: 'Longitude', radius: 'Radius in metres', outside: 'Outside the shop', noLocation: 'No location', attendanceFrom: 'First day of attendance',
  shift: 'Shift', starts: 'Starts', ends: 'Ends', restFrom: 'Rest from', restTo: 'Rest to', graceMinutes: 'Grace in minutes', validFrom: 'From which day',
  holiday: 'Holiday', date: 'Date', kind: 'Kind', allShops: 'All shops', shopIds: 'Shops', shops: 'Shops',
  weeklyOffs: 'Weekly days off', from: 'From which day', days: 'Days', to: 'Changed to', way: 'Way of checking in',
  checkIn: 'Check-in', checkOut: 'Check-out', closedAt: 'End of the work', decision: 'Decision', firstHalf: 'First half', secondHalf: 'Second half',
  askedCheckIn: 'Check-in asked for', askedCheckOut: 'Check-out asked for', comment: 'Answer',
  part: 'Extra time', found: 'Found', minutes: 'Confirmed', choice: 'Choice', madeBy: 'Who chose', otherDay: 'Other day off', dayOff: 'The free day',
  newPhone: 'New phone',
  pointsConfirmed: 'Points confirmed', outOfDate: 'Approved without what changed since the review',
  paidOn: 'Paid on', undoneOn: 'Came back, or noticed, on', file: 'Bank file', format: 'Format', notPaidBy: 'Not paid by the bank from file', fileOwn: 'Your own bank file', notPaidByOwn: 'Not paid by the bank from your own file', hold: 'Salary held',
  line: 'Goes for', account: 'Account in the books', bookedOn: 'In the books on',
  setting: 'Setting', value: 'Value', department: 'Department', code: 'Code', archived: 'Archived',
  version: 'Version', signedOn: 'Signed on',
  legalGroup: 'Legal group', apprentice: 'Apprentice', leavingKind: 'How the job ends', document: 'Kind',
  leaveType: 'Leave type', leaveKind: 'Kind', shortName: 'Short name', credit: 'How the days are given', daysAYear: 'Days a year', afterMonths: 'Waiting time in months', joining: 'Who joins during the year gets',
  carryOver: 'Carried over, at most', halfDays: 'Half days', forWhom: 'For whom', onlyHr: 'Only HR records it', leaveDays: 'Days of leave', day: 'Day', giveBy: 'To be given by',
  faceCheck: 'Face check', leaveYearStart: 'The leave year starts on', leaveFrom: 'First day of leave', notEnoughLeave: 'When leave is not enough',
  decidesLeave: 'Who decides about leave', decidesCorrection: 'Who decides about corrections', decidesPermission: 'Who decides about permission', permissionLimits: 'Longest time in minutes, and how many a month',
  countedAs: 'Days that nobody settled', leaveYear: 'Leave year', carriedOver: 'Comes over', closeFrom: 'First month that is closed', months: 'Months', people: 'People', permissionFrom: 'From', permissionTo: 'To', unpaidMinutes: 'Unpaid', unanswered: 'Days until a reminder, until HR gets it, until the Owner is told',
  firstDay: 'First day', lastDay: 'Last day', leavePart: 'Part of the day', unpaidDays: 'Unpaid days', takenOut: 'Days taken out',
  pfRegistered: 'Registered for PF', pfCode: 'PF code', pfSince: 'Registered for PF since', defaultShop: 'Default shop',
  esiRegistered: 'Registered for ESI', esiCode: 'ESI code', esiSince: 'Registered for ESI since',
  place: 'Place', state: 'State', amounts: 'Amounts', checkedAgainst: 'Checked against', documentDate: 'Date of that document',
  firstMonth: 'First month', type: 'Type', wageGroup: 'Counts for PF and ESI', calc: 'Typed as', percent: 'Percentage', percentOf: 'Percentage of',
  report: 'Report', due: 'Due', dueMonth: 'Salary month', dueHalfYear: 'Half-year', dueYear: 'Year', duePaidIn: 'Paid in', dueOn: 'Last day', dueFile: 'File', approvedOn: 'Approved on', interest: 'Interest', fee: 'Fee', challan: 'Challan number',
  payslipMonth: 'Month', month: 'From which month', pfCover: 'PF', esiCover: 'ESI', employeeOn: 'The employee pays on', employerOn: 'The company pays on', until: 'Until',
  disabilityFrom: 'Disability from', notPaidFrom: 'Not paid through payroll from', notPaidReason: 'Why not paid through payroll', ptFreeReason: 'Why free from professional tax', maternityPaidBy: 'Who pays maternity leave', cutLate: 'Late and early minutes are not paid',
  confirmedBy: 'The Owner who said yes',
  pay: 'Salary from April to the month before', payWithoutBonus: 'Of it without bonus and gratuity', incomeTax: 'Income tax taken from it', lastYearPay: 'Salary of the tax year before',
  ptFirstHalf: 'Professional tax, April to September', ptSecondHalf: 'Professional tax, October to March',
  hours: 'Normal hours', freeDays: 'Paid free days', reducedForUnpaid: 'Reduced for unpaid days',
  halfYear: 'Half-year from', professionalTax: 'Professional tax', notBefore: 'Not taken before', countsForPt: 'Counts for professional tax', taxable: 'Counts as taxable pay',
  givenOn: 'Given on', monthlyCut: 'Planned a month', firstCut: 'First cut', skipped: 'Skipped months', what: 'What was owed', how: 'How', leaveOut: 'Left out of the run', afterApproval: 'After the approval',
  daysWorked: 'Days worked', payBefore: 'Pay before the new payroll', earlierDays: 'Days worked in the last month with work', earlierPay: 'Pay of the last month with work', noticePay: 'Notice pay', gratuity: 'Gratuity',
  missedMonth: 'PF of', paidBy: 'Who pays the share of the employee', consent: 'Consent of the inspector',
};

const HALVES = { PRESENT: 'Present', ABSENT: 'Absent', LEAVE: 'Leave', UNPAID_LEAVE: 'Unpaid leave', OFF: 'Day off', HOLIDAY: 'Holiday' };
const YES_OR_NO = { true: 'Yes', false: 'No' };
const words = (list: readonly { value: string; label: string }[]) => Object.fromEntries(list.map(({ value, label }) => [value, label]));
const capitals = (texts: Record<string, string>) => Object.fromEntries(Object.entries(texts).map(([value, text]) => [value, capital(text)]));
const titles = (list: { value: string; title: string }[]) => Object.fromEntries(list.map(({ value, title }) => [value, title]));

const VALUES: Record<string, Record<string, string>> = {
  isActive: { true: 'Active', false: 'Archived' },
  status: { ACTIVE: 'Active', ON_NOTICE: 'On notice', EXITED: 'Exited' },
  payType: { MONTHLY: 'Per month', HOURLY: 'Per hour' },
  hold: { yes: 'Yes' },
  format: { xlsx: 'Excel', csv: 'CSV' },
  // Of a shop, and of one person.
  outside: { FLAG: 'Allow and flag', REFUSE: 'Refuse', true: 'Allowed', false: 'The rule of the home shop decides' },
  noLocation: { FLAG: 'Allow and flag', REFUSE: 'Refuse' },
  // Of a holiday, a pay part, and a place for professional tax.
  kind: { NATIONAL: 'National', FESTIVAL: 'Festival', ...words(PART_KINDS), ...titles(PLACE_KINDS) },
  // Of a pay part, and of a payroll run.
  type: { EARNING: 'Earning', DEDUCTION: 'Deduction', MONTHLY: 'Monthly run', LEAVER: 'Leaver run', EXTRA: 'Extra run' },
  wageGroup: WAGE_GROUPS,
  calc: PART_CALCS,
  pfCover: capitals(PF_WORDS),
  esiCover: capitals(ESI_WORDS),
  employeeOn: PF_BASES,
  employerOn: PF_BASES,
  state: STATES,
  pfRegistered: YES_OR_NO,
  esiRegistered: YES_OR_NO,
  reducedForUnpaid: YES_OR_NO,
  countsForPt: YES_OR_NO,
  leaveOut: YES_OR_NO,
  afterApproval: YES_OR_NO,
  outOfDate: YES_OR_NO,
  what: { ADVANCE: 'Advance', OVERPAID: 'Overpaid pay' },
  how: { ...HOW_BACK, GIVEN_UP: 'Given up', MISTAKE: 'Entered by mistake' },
  taxable: YES_OR_NO,
  due: DUE_KINDS,
  dueFile: { MONTH: 'Of the month', ARREARS: 'Of arrears' },
  paidBy: { COMPANY: 'The company', EMPLOYEE: 'The employee' },
  maternityPaidBy: { COMPANY: 'The company', ESI: 'ESI' },
  cutLate: YES_OR_NO,
  allShops: { true: 'Yes', false: 'No' },
  archived: { true: 'Yes', false: 'No' },
  weeklyOffs: { none: 'None' },
  setting: Object.fromEntries(Object.entries(SETTINGS).map(([key, { title }]) => [key, title])),
  value: { ...titles([...NEW_PHONE_CHOICES, ...FORGOTTEN_CHOICES]), ...titles([...DAYS_CHOICES, ...ONE_DAY_CHOICES]), OWNER: 'The Owner', HR: 'The Owner or HR', OWNER_ALL: 'The Owner, and changes wait for the Owner' },
  way: { PHONE: WAYS.PHONE.title, HR_MARKS: WAYS.HR_MARKS.title, NOT_NEEDED: WAYS.NOT_NEEDED.title },
  // The home shop is always allowed and never named.
  shops: { none: 'No other shop' },
  decision: { COUNTED: 'Counted', TO_CHECK: 'To look at', REFUSED: 'Refused', ACCEPTED: 'Accepted', REJECTED: 'Rejected' },
  part: { DAY: 'Of the day', WEEK: 'Of the week' },
  choice: { DOUBLE_PAY: 'Double pay', OTHER_DAY: 'Other day off' },
  madeBy: { PERSON: 'The person', NONE_MADE: 'The person did not choose' },
  dayOff: { KEPT: 'Stays free in the roster' },
  firstHalf: HALVES,
  secondHalf: HALVES,
  employmentType: { FULL_TIME: 'Full time', PART_TIME: 'Part time', CONTRACT: 'Contract', INTERN: 'Intern' },
  legalGroup: words(LEGAL_GROUPS),
  leavingKind: words(LEAVING_KINDS),
  apprentice: { true: 'Yes', false: 'No' },
  document: words(DOCUMENT_KINDS),
  fatherOrHusband: words(RELATIVES),
  leaveKind: words(LEAVE_KINDS),
  credit: words(CREDITS),
  joining: words(JOINING),
  carryOver: { NO_LIMIT: 'No limit' },
  halfDays: { true: 'Yes', false: 'No' },
  onlyHr: { true: 'Yes', false: 'No' },
  leaveYearStart: words(LEAVE_YEAR_STARTS),
  faceCheck: titles(FACE_CHOICES),
  notEnoughLeave: titles(NOT_ENOUGH_CHOICES),
  decidesLeave: titles(DECIDES_CHOICES),
  decidesCorrection: titles(DECIDES_CHOICES),
  decidesPermission: titles(DECIDES_CHOICES),
  leavePart: words(PARTS),
};
const DATES = new Set(['dateOfBirth', 'joiningDate', 'exitDate', 'attendanceFrom', 'validFrom', 'date', 'from', 'signedOn', 'day', 'giveBy', 'leaveFrom', 'closeFrom', 'firstDay', 'lastDay', 'pfSince', 'esiSince', 'documentDate', 'until', 'disabilityFrom', 'otherDay', 'halfYear', 'givenOn', 'paidOn', 'undoneOn', 'dueOn', 'paymentDate', 'approvedOn', 'bookedOn']);
/** As in 2027-01. */
const MONTHS = new Set(['dueMonth', 'duePaidIn', 'payslipMonth', 'firstMonth', 'month', 'missedMonth', 'notPaidFrom', 'notBefore', 'firstCut']);
const LENGTHS = new Set(['found', 'minutes', 'unpaidMinutes']);
/** Written by the server by the clocks of the company, as in 2026-12-24 08:58. */
const TIMES = new Set(['checkIn', 'checkOut', 'closedAt', 'askedCheckIn', 'askedCheckOut']);

/** Of a payment to an authority. */
const DUE_AMOUNTS = new Set(['amount', 'interest', 'fee']);

/** "netTotal" to "Net total": a field of payroll that has no name of its own above. */
const spelledOut = (key: string) => {
  const words = key.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export const actionText = (action: string) => ACTIONS[action] ?? spelledOut(action);
export const fieldText = (field: string) => FIELDS[field] ?? spelledOut(field);

/** One line written in another way must not take the whole page with it. */
const startsWithDay = (value: string) => /^\d{4}-\d{2}-\d{2}/.test(value) && !Number.isNaN(Date.parse(value.slice(0, 10)));

export function valueText(field: string, value: string | null): string {
  if (value === null || value === '') return 'empty';
  if (DATES.has(field) && startsWithDay(value)) return formatDate(value.slice(0, 10));
  if (MONTHS.has(field)) return formatMonth(value);
  if (field === 'dueHalfYear') return halfYearText(value);
  if (field === 'dueYear') return value.slice(0, 4);
  if (field === 'percent') return `${value}%`;
  if (LENGTHS.has(field)) return lengthText(Number(value));
  if (TIMES.has(field) && startsWithDay(value)) return `${formatDate(value.slice(0, 10))}, ${value.slice(11)}`;
  // One day, two with "to" between them, or a list. The period of a payroll run is a month, and stays as it is.
  if (field === 'days' || field === 'period' || field === 'takenOut') return value.replace(/\d{4}-\d{2}-\d{2}/g, (day) => formatDate(day));
  if (field === 'skipped') return value.replace(/\d{4}-\d{2}/g, (month) => formatMonth(month));
  if (field === 'forWhom') return forWhomText(value === 'EVERYBODY' ? [] : value.split(', '));
  return VALUES[field]?.[value] ?? value;
}

/** One change in words. A number that was only shown has no old or new value. */
export function changeText({ field, from, to }: HrHistoryLine['changes'][number], action?: string): string {
  if (action && RIGHTS.has(action)) return `Person: ${to ?? 'not known'}`;
  if (action?.startsWith('SETTING_') && (field === 'userId' || field === 'value')) {
    const [label, before, after] = field === 'userId'
      // Nobody named stands for the Owner.
      ? ['Contact person', from ?? 'The Owner', to ?? 'The Owner']
      // Only where the days come from has no value at the start.
      : ['Value', from ? valueText(field, from) : 'Nobody has chosen yet', to ? valueText(field, to) : 'Nobody has chosen yet'];
    // Only the first day or the reason changed.
    return before === after ? `${label}: ${after}` : `${label}: ${before} → ${after}`;
  }
  // The month that something was typed for. Elsewhere it is the one from which on something holds.
  if (field === 'month' && (action?.startsWith('PAY_INPUT_') || action?.startsWith('MONTH_'))) return `Month: ${valueText(field, to ?? from)}`;
  // Of one month. Elsewhere it is what was taken before the first month of the new payroll.
  if (field === 'incomeTax' && action?.startsWith('PAY_INPUT_')) return `Income tax: ${to ?? from}`;
  if (action?.startsWith('PAY_DUE_') && DUE_AMOUNTS.has(field)) return `${fieldText(field)}: ${rupees(to)}`;
  // The approval was entered by mistake.
  if (action === 'PAY_DUE_FILE_APPROVED' && field === 'approvedOn' && to === null) return `Not approved any more. It was approved on ${valueText(field, from)}`;
  // Of a salary. Elsewhere it is how a debt came back or was closed.
  if (field === 'how' && action?.startsWith('PAYMENT_')) return `How it was paid: ${HOW_PAID[to as keyof typeof HOW_PAID] ?? to}`;
  if (action === 'PAY_INPUT_TAKEN_OUT') return `${fieldText(field)}: ${valueText(field, from)}`;
  // How many days nobody had settled, and what HR said of them.
  if (field === 'countedAs') return `${from} ${from === '1' ? 'day' : 'days'} that nobody settled: ${to && HALVES[to as keyof typeof HALVES]}`;
  if (from === null && to === null) return fieldText(field);
  if (from === null) return `${fieldText(field)}: ${valueText(field, to)}`;
  // Only the first day or the reason of a setting changed.
  if (action?.startsWith('SETTING_') && from === to) return `${fieldText(field)}: ${valueText(field, to)}`;
  // A usual shift, a way of checking in or the rules of a leave type that were taken back before they started.
  if ((field === 'from' || (field === 'validFrom' && action === 'LEAVE_TYPE_CHANGED')) && to === null) return `It was to start on: ${valueText(field, from)}`;
  return `${fieldText(field)}: ${valueText(field, from)} → ${valueText(field, to)}`;
}
