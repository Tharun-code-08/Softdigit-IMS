import { inWords } from '../hr-setup/refusals';
import { balanceOn, entriesOf, fromLastYear, isOpening, mostToTake, sumOf, type Days } from './balance';
import { byJoiningDay, type LeavePerson } from './credits';
import { inDays, type LeaveStart, type TypeFacts } from './leave-rules';
import { leaveYears } from './leave-year';

/**
 * What HR puts right by hand after a joining day was corrected. No database here. A written credit is never changed, and its
 * key counts once, so the server does not give those days again on another day.
 */
type Misplaced = {
  written: Days;
  /** What today's joining day gives in its place. */
  due: Days | undefined;
  /** It was due before leave started here, so the opening balance should have it. */
  isEarly: boolean;
  /** By how much the balance is wrong: above 0 days are missing, below 0 there are too many. */
  change: number;
  /** So many of those that are too many can be taken off. The others are used. */
  off: number;
  /** The change when the opening balance does not have the days that were due early. */
  lacking: number;
  /** HR has entered something since. No line says what it was for, so this may be done already. */
  mayBeDone: boolean;
  /** Days were taken off before the day on which these are due now, and only HR can give them back. */
  mayBeMissing: boolean;
};

/**
 * A sentence for each written credit that today's joining day would not give, or would give on another day, as long as that
 * makes the balance a wrong one. `asOf`: the day whose balance is shown.
 */
export function misplacedCredits(person: LeavePerson, type: TypeFacts, start: LeaveStart, asOf: Date): string[] {
  // Nobody can enter a line for a type in the archive.
  if (type.archived) return [];
  const balance = (entries: Days[]) => balanceOn(entries, type, start, asOf);
  const lines = person.lines.filter(({ typeId }) => typeId === type.id).sort((a, b) => a.day.getTime() - b.day.getTime());
  let entries: Days[] = entriesOf(person, type, start, asOf);
  let most = mostToTake(person, type, start, asOf);
  // One after the other, so that all of them together put the balance right.
  return lines.filter(({ kind }) => kind === 'CREDIT').flatMap((written) => {
    const due = byJoiningDay(person, type, start, written);
    const isEarly = !!due && due.day < start.from;
    const before = balance(entries);
    // Once its leave year is over, no more of it is there than what came over, then and with each later year.
    const cameOver = leaveYears(written.day, asOf, start.yearStart).slice(1).map((year) => fromLastYear(entries, type, start, year) ?? 0);
    const there = Math.max(0, Math.min(most, ...cameOver));

    const others = entries.filter((entry) => entry !== written);
    const withDue = due ? [...others, due] : others;
    entries = isEarly ? others : withDue;
    const change = sumOf([balance(entries), -before]);
    const lacking = isEarly ? Math.max(sumOf([balance(withDue), -before]), -there) : 0;
    const off = Math.min(Math.max(0, -change), there);
    most = sumOf([most, -off]);

    const byHand = lines.filter((line) => line.kind === 'ADJUSTED' && !isOpening(line) && line.enteredAt > written.enteredAt);
    const takenOff = due && due.day > written.day ? -sumOf(byHand.filter(({ day, days }) => days > 0 || day < due.day).map(({ days }) => days)) : 0;
    // Not when they would have lapsed since.
    const mayBeMissing = !!due && takenOff > Math.max(0, -change) && balance([...entries, due]) > balance(entries);

    const toDo = whatToDo({ written, due, isEarly, change, off, lacking, mayBeDone: byHand.length > 0, mayBeMissing }, asOf);
    return toDo.length ? [[whatIsWrong(written, due, isEarly, asOf), ...toDo].join(' ')] : [];
  });
}

/** "it" or "them" */
const them = (days: number) => (days === 1 ? 'it' : 'them');

/** "The 12 days of 1 January 2027 do not fit the joining day any more. By that day they come on 15 November 2027." */
function whatIsWrong({ day, days }: Days, due: Days | undefined, isEarly: boolean, asOf: Date): string {
  const [does, they] = days === 1 ? ['does', 'it'] : ['do', 'they'];
  const wrong = `The ${inDays(days)} of ${inWords(day)} ${does} not fit the joining day any more.`;
  if (!due) return wrong;
  const comes = due.day <= asOf ? 'came' : due.days === 1 ? 'comes' : 'come';
  return `${wrong} By that day ${due.days === days ? they : inDays(due.days)} ${comes} on ${inWords(due.day)}${isEarly ? ', before leave started here' : ''}.`;
}

/** "Take them off here, and add them on that day." Nothing when the balance is right, or when the days are used. */
function whatToDo({ written: { days }, due, isEarly, change, off, lacking, mayBeDone, mayBeMissing }: Misplaced, asOf: Date): string[] {
  const [take, add] = mayBeMissing ? ['Otherwise take', 'Otherwise add'] : ['Take', 'Add'];
  const notDone = mayBeDone ? ['that is not done yet'] : [];
  const when = (conditions: string[]) => (conditions.length ? `, if ${conditions.join(' and ')}` : '');
  const toDo: string[] = [];
  if (mayBeMissing) {
    const difference = change > 0 ? ` and ${inDays(change)} more` : change < 0 ? `, but ${inDays(-change)} less` : '';
    toDo.push(`If days were taken off here for this before then and not added back yet, add as many again${difference}.`);
  }
  if (off) {
    const isAsMany = due?.days === days;
    const inOpening = isEarly ? [`the opening balance has ${isAsMany ? them(days) : `the ${inDays(due!.days)}`} already`] : [];
    // What is used of the days already does not come a second time.
    const later = due && due.day > asOf ? sumOf([due.days, change, off]) : 0;
    const andLater = later > 0 ? `, and add ${isAsMany ? them(off) : inDays(later)} on that day` : '';
    toDo.push(`${take} ${off === days ? them(days) : inDays(off)} off here${when([...inOpening, ...notDone])}${andLater}.`);
  }
  if (lacking) toDo.push(`${lacking > 0 ? `Add ${inDays(lacking)}` : `Take ${inDays(-lacking)} off`} here${when([`the opening balance does not have the ${inDays(due!.days)}`, ...notDone])}.`);
  if (change > 0) toDo.push(`${add} ${inDays(change)} here${when(notDone)}.`);
  return toDo;
}
