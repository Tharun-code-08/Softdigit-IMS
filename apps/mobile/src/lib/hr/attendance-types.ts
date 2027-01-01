/**
 * A day of attendance as the server sends it (the website's hooks/use-attendance and use-hr-extra). Days are YYYY-MM-DD in
 * the company's time zone. Times are instants, only the times of the shift are HH:MM.
 */

export type HalfResult = 'PRESENT' | 'ABSENT' | 'LEAVE' | 'UNPAID_LEAVE' | 'OFF' | 'HOLIDAY';
/** What HR can set by hand. */
export type HandResult = Extract<HalfResult, 'PRESENT' | 'ABSENT' | 'UNPAID_LEAVE'>;
/** Approved leave in one half of a day. `paid`: from the balance. */
export type DayLeave = { requestId: string; type: { id: string; name: string; shortName: string }; paid: boolean };
export type LeaveHalves = { first: DayLeave | null; second: DayLeave | null };
export type DayState =
  | 'NO_ATTENDANCE' | 'COMING' | 'FREE' | 'STARTS_LATER' | 'NOT_IN' | 'WORKING' | 'NOT_CHECKED_OUT' | 'DONE' | 'NOT_COMPLETE' | 'NO_SHIFT' | 'TO_BE_MARKED';
export type PunchMark =
  | 'OUTSIDE' | 'NO_LOCATION' | 'POOR_LOCATION' | 'FAKE_LOCATION' | 'TIME_NOT_SURE' | 'NEW_PHONE' | 'NOT_BY_PHONE' | 'FACE_DIFFERENT' | 'FACE_NOT_CHECKED' | 'FACE_NOT_REGISTERED' | 'PHOTO_MISSING' | 'AFTER_TIME' | 'SENT_LATER';
type Shop = { id: string; name: string };

/** A check-in or check-out as the phone sent it. HR never changes it, only decides whether it counts. */
export type Punch = {
  id: string;
  kind: 'IN' | 'OUT';
  /** When the tap was. */
  time: string;
  receivedAt: string;
  /** TO_CHECK counts until HR decides. REFUSED and REJECTED do not count. */
  state: 'COUNTED' | 'TO_CHECK' | 'REFUSED' | 'ACCEPTED' | 'REJECTED';
  marks: PunchMark[];
  /** The shop they were at, else the nearest one. */
  shop: Shop | null;
  place: 'AT_SHOP' | 'OUTSIDE' | 'UNKNOWN';
  /** Metres to `shop`. */
  distance: number | null;
  photo: 'NONE' | 'WAITING' | 'HERE';
  reason: string | null;
  decision: { by: string | null; at: string; reason: string | null } | null;
};

/** What a person asked for in the HR app, which waits for HR. A time that is null in `asked` stays as it is. */
export type AskedCorrection = {
  id: string;
  asked: { checkIn: string | null; checkOut: string | null };
  /** What counted when they asked. */
  recorded: { checkIn: string | null; checkOut: string | null; closedAt: string | null };
  reason: string;
  askedAt: string;
};

export type HandHalves = { first: HandResult | null; second: HandResult | null };
type Told = { id: string; reason: string; by: string | null; at: string };
/** The corrections of HR that count. A time that is null was not typed. */
export type Corrected = {
  times: (Told & {
    checkIn: string | null;
    checkOut: string | null;
    /** Not null when a request of the person led to it: the reason is theirs. */
    request: (Pick<AskedCorrection, 'asked'> & { by: string | null; at: string; comment: string | null; kept: boolean }) | null;
  }) | null;
  /** A half is null when it was leave. */
  result: (Told & HandHalves) | null;
  /** Why HR has to look at the corrected day again. */
  lookAgain: 'NEW_CHECK_IN' | 'DAY_CHANGED' | 'TIMES_AFTER_RESULT' | null;
};

export type Day = {
  date: string;
  state: DayState;
  /** Null while open, and for work on a day without a shift. */
  first: HalfResult | null;
  second: HalfResult | null;
  kind: 'NOT_WORKING' | 'SHIFT' | 'OFF' | 'HOLIDAY' | 'NO_SHIFT';
  shift: { id: string; name: string; starts: string; ends: string; restFrom: string | null; restTo: string | null } | null;
  holiday: string | null;
  shop: Shop | null;
  way: 'PHONE' | 'HR_MARKS' | 'NOT_NEEDED';
  /** The times that count, also when HR typed them. */
  checkIn: string | null;
  checkOut: string | null;
  checkOutUntil: string | null;
  /** Closed automatically with this time. With a check-out beside it there are two times, and HR chooses. */
  closedAt: string | null;
  waitingForHr: boolean;
  /** When the work ended is not settled. The day can wait for something else. */
  endOpen: boolean;
  workedMinutes: number;
  lateMinutes: number;
  earlyMinutes: number;
  extraMinutes: number;
  /** Also of a day still to come. Null without leave, on a day off and on a holiday. */
  leave?: LeaveHalves | null;
  /** What is worked of the shift, without the half on leave and without permission at its start or its end. */
  workFrom?: string | null;
  workTo?: string | null;
  /** They worked on leave: HR takes the leave back, or keeps the day. */
  cameOnLeave?: boolean;
  punches: Punch[];
  corrected: Corrected | null;
  /** HR looked at the day and left it as it is. Null when nobody did, or once something about the day has changed. */
  kept?: { reason: string; by: string | null; at: string } | null;
};

export type Person = { employeeId: string; name: string; employeeCode: string; designation: string | null; shop: Shop | null };

export type MonthDay =
  & Pick<Day, 'date' | 'state' | 'first' | 'second' | 'kind' | 'holiday' | 'checkIn' | 'checkOut' | 'closedAt' | 'lateMinutes' | 'workedMinutes' | 'leave'>
  & { waiting: boolean; corrected: boolean };

/** One line for each day or check-in: done, or why not. `before` and `after` only for corrections. */
export type ResultLine = { employeeId: string; date: string; name: string; ok: boolean; problem: string | null; before: MonthDay | null; after: MonthDay | null };

export type ExtraPart = 'DAY' | 'WEEK';
export type ExtraWarning = 'DAY_TOO_LONG' | 'WEEK_TOO_LONG' | 'UNDER_18';
export type ExtraTime = {
  /** For WEEK the Saturday it ends on. */
  date: string;
  part: ExtraPart;
  /** Minutes, always more than 0. */
  found: number;
  /** All that was worked in the week of the day, up to today. */
  weekMinutes: number;
  warnings: ExtraWarning[];
};

/** What somebody gets for work on a paid holiday. */
export type HolidayWork = {
  date: string;
  /** Null when it is no holiday any more, and a choice still stands. */
  holiday: string | null;
  workedMinutes: number;
  choice: { id: string; choice: 'DOUBLE_PAY' | 'OTHER_DAY'; otherDay: string | null } | null;
  /** Why a choice waits again. */
  problem: 'NO_WORK' | 'OTHER_DAY' | null;
  /** The days that can be given off now. Empty while a choice stands. */
  otherDays: string[];
};
