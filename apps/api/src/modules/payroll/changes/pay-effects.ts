import { type PayLineEntry, type PayLineSpan, paidDays, replayPayLines } from '../pay-lines';

/** What a yes does to a line that the request does not name. END_LOST: its place is taken, and the last day that somebody typed for it does not count for the new pay. */
export type LineEffectKind = 'TAKEN_OUT' | 'STAYS' | 'CHANGES' | 'COMES_BACK' | 'END_LOST';
/** `until`: the last day of the line after the yes; of one that is taken out, or whose end is lost, the last day before it. */
export type LineEffect<T> = { line: T; effect: LineEffectKind; until: Date | null };
/** Pay from a day on, or with a line its last day. `lastDay`: of pay that ends already as it is entered. */
type Asked = { lineId: string | null; day: Date; lastDay: Date | null };

const NEW = 'new';
const timeOf = (day: Date | null) => day?.getTime() ?? null;

/**
 * What a yes in this moment does to all lines of one person and one part, by the rules of every other change. No database here.
 * `until`: the last day of the new pay, when a planned line follows it. `others`: the lines that end in another way than before,
 * and those that go on after the day that was asked for. Not the line that the request is about. The one whose place the new pay
 * takes is there only when it had a typed last day that the new pay goes past.
 */
export function effectsOfYes<T extends PayLineEntry & PayLineSpan>(lines: readonly T[], { lineId, day, lastDay }: Asked, now: Date, today: Date): { until: Date | null; others: LineEffect<T>[] } {
  const own = lines.find(({ id }) => id === lineId);
  const isMistake = !!own && day < own.effectiveFrom;
  const entries: PayLineEntry[] = lines.map((line) => (line === own ? { ...line, ...(isMistake ? { voidedAt: now } : { endedOn: day, endedAt: now }) } : line));
  if (!lineId) {
    const createdAt = new Date(Math.max(now.getTime(), ...lines.map((line) => line.createdAt.getTime() + 1)));
    entries.push({ id: NEW, effectiveFrom: day, createdAt, typedOn: today, endedOn: lastDay, endedAt: lastDay && createdAt, voidedAt: null });
  }
  const ends = replayPayLines(entries);
  const from = isMistake ? own.effectiveFrom : day;
  const isNamed = (line: T) => (lineId ? line === own : !!paidDays(line, { from: day, to: day }));
  const until = ends.get(NEW)?.effectiveTo ?? null;
  const goesPast = ({ endReason, effectiveTo }: T) => !lineId && endReason === 'REMOVED' && !!effectiveTo && (!until || until > effectiveTo);
  const others = lines.flatMap((line): LineEffect<T>[] => {
    if (isNamed(line)) return goesPast(line) ? [{ line, effect: 'END_LOST', until: line.effectiveTo }] : [];
    const after = ends.get(line.id)!;
    const [counted, counts] = [line.endReason !== 'CORRECTED', after.endReason !== 'CORRECTED'];
    if (!counts) return counted ? [{ line, effect: 'TAKEN_OUT', until: line.effectiveTo }] : [];
    if (!counted) return [{ line, effect: 'COMES_BACK', until: after.effectiveTo }];
    if (timeOf(after.effectiveTo) !== timeOf(line.effectiveTo)) return [{ line, effect: 'CHANGES', until: after.effectiveTo }];
    return line.effectiveFrom > from ? [{ line, effect: 'STAYS', until: line.effectiveTo }] : [];
  });
  return { until, others: others.sort((a, b) => a.line.effectiveFrom.getTime() - b.line.effectiveFrom.getTime()) };
}
