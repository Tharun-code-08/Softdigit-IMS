import type { HrHomeShop, HrJobLine } from '@prisma/client';
import { versionOn, type FromDay } from '../hr-setup/shift-times';

/**
 * The job of a person by date. No database here. A line holds until the next one, the first one from any day. The shop has
 * lines of its own, because the roster and the attendance read them.
 */
export const LINE_FIELDS = ['departmentId', 'designation', 'reportsToId', 'employmentType', 'legalGroup', 'apprentice'] as const;
export type LineField = (typeof LINE_FIELDS)[number];
export const JOB_FIELDS = ['shopId', ...LINE_FIELDS] as const;
export type JobField = (typeof JOB_FIELDS)[number];
/** What the employee's record has too, as a copy of what holds on the person's day. */
export const RECORD_FIELDS = ['shopId', 'departmentId', 'designation', 'reportsToId', 'employmentType'] as const satisfies readonly JobField[];

type LineFacts = Pick<HrJobLine, LineField>;
export type JobFacts = LineFacts & Pick<HrHomeShop, 'shopId'>;
export type JobRecord = Pick<JobFacts, (typeof RECORD_FIELDS)[number]>;
export type JobChange = Partial<JobFacts>;

export type EnteredBy = Pick<HrJobLine, 'reason' | 'enteredById' | 'enteredAt'>;
/** `applied`: it has reached the record. */
type Entered = FromDay & EnteredBy & { applied: boolean };
/** `ownFields`: what the line changed itself. The rest it has from the line before. */
export type JobLine = Entered & LineFacts & { ownFields: LineField[] };
export type ShopLine = Entered & Pick<HrHomeShop, 'shopId'>;
/** Oldest first. */
export type Lines = { jobs: JobLine[]; shops: ShopLine[] };

export const NOBODY: EnteredBy = { reason: null, enteredById: null, enteredAt: null };
const time = ({ validFrom }: FromDay) => validFrom?.getTime() ?? -Infinity;
const oldestFirst = <T extends FromDay>(lines: T[]): T[] => [...lines].sort((a, b) => time(a) - time(b));
const startsOn = (day: Date) => (line: FromDay) => time(line) === day.getTime();
const put = <T extends FromDay>(lines: T[], line: T): T[] => oldestFirst([...lines.filter((one) => time(one) !== time(line)), line]);

const factsOf = ({ departmentId, designation, reportsToId, employmentType, legalGroup, apprentice }: LineFacts): LineFacts =>
  ({ departmentId, designation, reportsToId, employmentType, legalGroup, apprentice });
const plain = (value: unknown) => (value instanceof Date ? value.getTime() : (value ?? ''));
/** Of two values of a record. An empty text is no text. */
export const isSame = (a: unknown, b: unknown) => plain(a) === plain(b);

/** What holds on a day. */
export const factsOn = ({ jobs, shops }: Lines, day: Date): JobFacts => ({ ...factsOf(versionOn(jobs, day)!), shopId: versionOn(shops, day)!.shopId });

/** The lines of somebody without any: what the record says, from any day. */
export function firstLines({ shopId, departmentId, designation, reportsToId, employmentType }: JobRecord): Lines {
  const entered = { validFrom: null, applied: true, ...NOBODY };
  return { jobs: [{ ...entered, departmentId, designation, reportsToId, employmentType, legalGroup: null, apprentice: false, ownFields: [] }], shops: [{ ...entered, shopId }] };
}

/** The first days of all changes, oldest first. */
export const changeDays = ({ jobs, shops }: Lines): Date[] =>
  [...new Set([...jobs, ...shops].flatMap(({ validFrom }) => validFrom?.getTime() ?? []))].sort((a, b) => a - b).map((day) => new Date(day));

/** Works out every line from the one before it. One that changed nothing itself goes; the first one always stays. */
function carried(lines: JobLine[]): JobLine[] {
  const done: JobLine[] = [];
  for (const line of lines) {
    const before = done.at(-1);
    if (!before) done.push(line);
    else if (line.ownFields.length) done.push({ ...line, ...factsOf(before), ...Object.fromEntries(line.ownFields.map((field) => [field, line[field]])) });
  }
  return done;
}

/** What of a change is new on its first day. A value that holds there already changes nothing. */
export function newIn(lines: Lines, from: Date, change: JobChange): JobChange {
  const now = factsOn(lines, from);
  return Object.fromEntries(JOB_FIELDS.filter((field) => change[field] !== undefined && !isSame(change[field], now[field])).map((field) => [field, change[field]]));
}

/** With what newIn answers. A second change from the same day goes into the same line, and each later line takes what it did not change itself. */
export function withChange(lines: Lines, from: Date, change: JobChange, by: EnteredBy): Lines {
  const { shopId, ...facts } = change;
  const entered = { validFrom: from, applied: false, ...by };
  const own = lines.jobs.find(startsOn(from))?.ownFields ?? [];
  const ownFields = LINE_FIELDS.filter((field) => field in facts || own.includes(field));
  return {
    jobs: Object.keys(facts).length ? carried(put(lines.jobs, { ...factsOf(versionOn(lines.jobs, from)!), ...facts, ...entered, ownFields })) : lines.jobs,
    shops: shopId === undefined ? lines.shops : put(lines.shops, { shopId, ...entered }),
  };
}

const without = ({ jobs, shops }: Lines, isGone: (line: FromDay) => boolean): Lines => ({ jobs: carried(jobs.filter((line) => !isGone(line))), shops: shops.filter((line) => !isGone(line)) });
/** Without the change of one day, shop included. */
export const withoutDay = (lines: Lines, day: Date) => without(lines, startsOn(day));
/** Without what would start after somebody's last day. */
export const withoutAfter = (lines: Lines, lastDay: Date) => without(lines, (line) => time(line) > lastDay.getTime());

/**
 * After another joining day. The change of the old one starts on the new one, and so does every change between the two:
 * the last one of a field counts. When a coming joining day is cleared, what was to start with it starts today.
 */
export function moved(lines: Lines, joined: Date | null, joins: Date | null, today: Date): Lines {
  const to = joins ?? (joined && joined > today ? today : null);
  if (!to || to.getTime() === joined?.getTime()) return lines;
  const old = joined?.getTime() ?? -Infinity;
  const [first, last] = [Math.min(old, to.getTime()), Math.max(old, to.getTime())];
  const isBetween = (line: FromDay) => line.validFrom !== null && time(line) >= first && time(line) <= last;
  const [jobs, shops] = [lines.jobs.filter(isBetween), lines.shops.filter(isBetween)];
  const [job, shop] = [jobs.at(-1), shops.at(-1)];
  const ownFields = LINE_FIELDS.filter((field) => jobs.some((line) => line.ownFields.includes(field)));
  return {
    jobs: job ? carried(oldestFirst([...lines.jobs.filter((line) => !isBetween(line)), { ...job, ownFields, validFrom: to }])) : lines.jobs,
    shops: shop ? oldestFirst([...lines.shops.filter((line) => !isBetween(line)), { ...shop, validFrom: to }]) : lines.shops,
  };
}

/** Who somebody reports to, from a day on. */
export type ManagerLine = FromDay & Pick<HrJobLine, 'reportsToId'>;

/**
 * A circle of managers that a change of one person makes: "Priya reports to Ravi, Ravi reports to Priya". It is looked for
 * on the first day and on every later day on which anybody's manager changes. One that was there before stays.
 */
export function newCircle(everybody: ReadonlyMap<string, ManagerLine[]>, personId: string, before: ManagerLine[], after: ManagerLine[], from: Date): string[] | null {
  const starts = [...everybody.values(), before, after].flat().flatMap(({ validFrom }) => (validFrom && validFrom > from ? validFrom.getTime() : []));
  const circleOn = (day: Date, own: ManagerLine[]): string[] | null => {
    const chain = [personId];
    for (let next = versionOn(own, day)?.reportsToId; next && !chain.slice(1).includes(next); next = versionOn(everybody.get(next) ?? [], day)?.reportsToId) {
      if (next === personId) return chain;
      chain.push(next);
    }
    return null;
  };
  for (const day of [...new Set([from.getTime(), ...starts])].sort((a, b) => a - b)) {
    const circle = circleOn(new Date(day), after);
    if (circle && !circleOn(new Date(day), before)) return circle;
  }
  return null;
}
