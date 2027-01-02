/**
 * Counting a stock count without a signal: the count as it was read last (the sheet), and the numbers of this phone that the server does not have yet.
 * How they lie over each other, what goes out, and what an answer means. Pure rules, tested in count-sheet.test.ts; lib/count-store keeps the sheets,
 * lib/count-numbers the numbers, and lib/send-counts sends them.
 *
 * A number is compared with the stock of the moment it was counted. So it goes out with its age, and with the receipts and issues of this phone that were made
 * before it: their goods were on the shelf already, or gone from it, and the server hears of them only now.
 */
import { companyToday, timeOn } from '@/lib/kit/clock';
import type { OfflineOperation } from '@/lib/offline-queue';
import type { Stocktake, StocktakeItem } from '@/lib/stock-count';
import { textBytes } from '@/lib/text-mark';
import type { WaitingRow } from '@/lib/waiting-rules';

// The numbers

/** A receipt or an issue of this phone that was made before a number and had not reached the server yet. */
export type MadeBefore = {
  /** Its row in the queue, or that of its correction. */
  row: string;
  kind: 'receipt' | 'issue';
  /** When it was made. */
  at: number;
  /** Once the server has it. */
  id?: string;
  /** Left out while it is on its way. `fix`: it was refused. `draft`: it is saved, and its goods are not in the books. `lost`: it is not on the phone any more, and nobody knows what became of it. */
  end?: 'posted' | 'fix' | 'draft' | 'lost';
};

/**
 * `waiting`: on its way. `again`: it has to be counted again. `refused`: for the reason given. `twice`: the same person has another number for it, from another phone, and
 * says which one counts. `older`: somebody has counted it later. `gone`: it is not in the count any more.
 */
export type NumberState = 'waiting' | 'again' | 'refused' | 'twice' | 'older' | 'gone';

/** What is not on the server yet of one line of a count. */
export type KeptNumber = {
  itemId: string;
  productId: string;
  code: string;
  /** Another one after each change: an answer is about what was sent, and not about what has come since. */
  mark: number;
  /** When it was counted, by the clock of this phone. */
  at: number;
  quantity?: number;
  notes?: string;
  serials?: string[];
  /** When the line had been counted last, as far as the person knew: what the server has from after that is news to them. */
  saw: string | null;
  /** Numbers for this line that went out without an answer, so the server can have one of them. */
  tried?: number[];
  /** Left out until the queue was looked at. */
  after?: MadeBefore[];
  /** Until then: drafts that the number in its place has waited for. The queue has finished with them. */
  drafts?: MadeBefore[];
  /** It goes out also while one of `after` needs something. */
  isLet?: boolean;
  state: NumberState;
  words?: string;
  /** The other one, for `twice`. `goneAt`: it does not stand on the server any more, as this one has taken its place, and it was counted then by the clock of this phone. */
  theirs?: { quantity: number; at: string; goneAt?: number };
  unanswered?: boolean;
};

/** Why nothing of a count is sent just now. */
export type Stop = { kind: 'closed' | 'refused'; words: string; at: number; status?: string };

export type CountEntry = {
  companyId: string;
  userId: string;
  countId: string;
  shopId: string;
  /** "SC-0012", and its name: the sheet can be gone. */
  number: string;
  title: string;
  /** Counts the changes. */
  turn: number;
  numbers: KeptNumber[];
  /** What the person is to know and has not seen yet. */
  told: string[];
  stop?: Stop;
};

export type Entered = { quantity: number } | { notes: string } | { serials: string[] };

export const emptyEntry = ({ id, shopId, sessionNumber }: Pick<Stocktake, 'id' | 'shopId' | 'sessionNumber'>, title: string, person: { userId: string; companyId: string }): CountEntry => ({
  ...person, countId: id, shopId, number: sessionNumber, title, turn: 0, numbers: [], told: [],
});

const without = (numbers: readonly KeptNumber[], itemId: string): KeptNumber[] => numbers.filter((one) => one.itemId !== itemId);
/** What is over: it is only told. */
const isOver = ({ state }: KeptNumber): boolean => state === 'older' || state === 'gone';
const isOpen = (ref: MadeBefore): boolean => ref.end !== 'posted';

/** Puts what somebody has entered on a line in the place of what waits for it. */
export function withEntered(entry: CountEntry, item: Pick<StocktakeItem, 'id' | 'productId' | 'productCode' | 'countedAt'>, entered: Entered, now: number): CountEntry {
  const turn = entry.turn + 1;
  const found = entry.numbers.find(({ itemId }) => itemId === item.id);
  const before = found && !isOver(found) ? found : undefined;
  const base: KeptNumber = before ?? { itemId: item.id, productId: item.productId, code: item.productCode, mark: turn, at: now, saw: item.countedAt, after: [], state: 'waiting' };
  const next: KeptNumber = { ...base, ...entered, mark: turn };
  if ('quantity' in entered) {
    const sent = before?.unanswered && before.quantity !== undefined ? [before.quantity] : [];
    const tried = [...(before?.tried ?? []), ...sent];
    // While it waits they see their own number, and not what has come meanwhile.
    const isStill = before?.state === 'waiting' && before.quantity !== undefined;
    Object.assign(next, { at: now, state: 'waiting', saw: isStill ? before.saw : item.countedAt, tried: tried.length > 0 ? tried : undefined });
    // Looked for anew, as more of them can have been made by now.
    next.after = undefined;
    next.drafts = before?.isLet ? undefined : before?.after?.filter(({ end }) => end === 'draft' || end === 'lost');
    for (const name of ['words', 'theirs', 'isLet'] as const) delete next[name];
  }
  return { ...entry, turn, numbers: [...without(entry.numbers, item.id), next] };
}

const change = (entry: CountEntry, itemId: string, apply: (number: KeptNumber) => KeptNumber): CountEntry =>
  ({ ...entry, numbers: entry.numbers.map((one) => (one.itemId === itemId ? apply(one) : one)) });

// The documents before it

type QueueRow = Pick<OfflineOperation, 'id' | 'shopId' | 'path' | 'payload' | 'state' | 'post' | 'posted' | 'documentId' | 'discardedAt' | 'savedAt' | 'replaced'>;

/** The receipts and issues in the queue that were made before a number of this product was counted, and are still to be posted. */
export function documentsBefore(rows: readonly QueueRow[], { shopId, productId, at }: { shopId: string; productId: string; at: number }): MadeBefore[] {
  return rows.flatMap(({ id, shopId: of, path, payload, state, post, documentId, savedAt = 0 }) => {
    const { items } = payload as { items?: unknown };
    const has = Array.isArray(items) && (items as { productId?: unknown }[]).some((item) => item.productId === productId);
    return state !== 'done' && post === true && of === shopId && savedAt <= at && has ? [{ row: id, kind: path === '/goods-receipts' ? 'receipt' as const : 'issue' as const, at: savedAt, ...(documentId ? { id: documentId } : {}) }] : [];
  });
}

/** What has become of a document. Null: the person has deleted it, so its goods never came. One that was corrected stands in the queue under another key. */
function followed(ref: MadeBefore, rows: readonly QueueRow[]): MadeBefore | null {
  if (!isOpen(ref)) return ref;
  const row = rows.find(({ id }) => id === ref.row) ?? rows.find(({ replaced }) => replaced?.includes(ref.row));
  // A finished row goes after a while. Of a draft the id is known by then.
  if (!row) return { ...ref, end: ref.id ? 'draft' : 'lost' };
  if (row.discardedAt) return null;
  const { end: _end, ...rest } = ref;
  const now: MadeBefore = { ...rest, row: row.id, ...(row.documentId ? { id: row.documentId } : {}) };
  if (row.state === 'pending') return now;
  if (row.state === 'conflict') return { ...now, end: 'fix' };
  return { ...now, end: row.posted ? 'posted' : now.id ? 'draft' : 'lost' };
}

const sameRefs = (one: readonly MadeBefore[] | undefined, other: readonly MadeBefore[]): boolean => JSON.stringify(one) === JSON.stringify(other);

/** Looks for the documents before each number that has none yet, and what has become of the others. The same entry when nothing is another thing. */
export function withDocuments(entry: CountEntry, rows: readonly QueueRow[]): CountEntry {
  let isNew = false;
  const numbers = entry.numbers.map((number) => {
    if (isOver(number) || number.quantity === undefined) return number;
    const refs = number.after ?? [...(number.drafts ?? []), ...documentsBefore(rows, { shopId: entry.shopId, productId: number.productId, at: number.at })];
    const after = refs.flatMap((ref) => followed(ref, rows) ?? []);
    if (sameRefs(number.after, after)) return number;
    isNew = true;
    return { ...number, after, drafts: undefined };
  });
  return isNew ? { ...entry, numbers } : entry;
}

/** What the server says of a draft: it can have been posted from its own page. `isThere` false: it was deleted, or reversed. */
export const withDraft = (entry: CountEntry, id: string, found: { isThere: boolean; isPosted: boolean }): CountEntry => ({
  ...entry,
  numbers: entry.numbers.map((number) => (number.after?.some((ref) => ref.id === id && isOpen(ref))
    ? { ...number, after: number.after.flatMap((ref) => (ref.id !== id || !isOpen(ref) ? [ref] : found.isPosted ? [{ ...ref, end: 'posted' as const }] : found.isThere ? [ref] : [])) }
    : number)),
});

/** The document that somebody has to look after before the number goes out, or null. */
export function heldBy({ state, isLet, after = [] }: KeptNumber): MadeBefore | null {
  if (state !== 'waiting' || isLet) return null;
  return after.find(({ end }) => end === 'fix' || end === 'draft' || end === 'lost') ?? null;
}
/** One of its documents is still on its way, and goes first. */
export const isAfterOne = ({ after }: KeptNumber): boolean => after === undefined || after.some(({ end }) => end === undefined);
/** The ids of saved drafts that numbers wait for. */
export const draftsBefore = (entries: readonly CountEntry[]): { kind: MadeBefore['kind']; id: string; shopId: string }[] => {
  const drafts = entries.flatMap(({ shopId, numbers }) => numbers.flatMap((number) => (number.after ?? []).flatMap(({ kind, id, end }) => (end === 'draft' && id && !number.isLet ? [{ kind, id, shopId }] : []))));
  return [...new Map(drafts.map((draft) => [draft.id, draft])).values()];
};

// What goes out

/** The server takes no more in one request. */
export const MOST_AT_ONCE = 200;
/** It knows no more documents for one number. */
const MOST_BEFORE = 50;

/** The numbers that can go out now, as many as one request takes. `sent`: the marks of those that went out in this round already. */
export const nextNumbers = ({ numbers }: CountEntry, sent: ReadonlySet<number> = new Set()): KeptNumber[] =>
  numbers.filter((number) => number.state === 'waiting' && !heldBy(number) && !isAfterOne(number) && !sent.has(number.mark)).slice(0, MOST_AT_ONCE);

export type SentLine = { itemId: string; countedQty?: number; secondsAgo?: number; notes?: string; serialNumbers?: string[]; after?: string[] };
export function asSent({ itemId, at, quantity, notes, serials, after = [] }: KeptNumber, now: number): SentLine {
  // A draft that somebody lets go is named too: the server counts it in only if it is posted by then.
  const ids = after.flatMap(({ id }) => id ?? []).slice(0, MOST_BEFORE);
  return {
    itemId,
    ...(quantity === undefined ? {} : { countedQty: quantity, secondsAgo: Math.max(0, Math.round((now - at) / 1000)), ...(ids.length > 0 ? { after: ids } : {}) }),
    ...(notes === undefined ? {} : { notes }),
    ...(serials === undefined ? {} : { serialNumbers: serials }),
  };
}

/** Written before they leave, for an app that is closed meanwhile. */
export const asUnanswered = (entry: CountEntry, marks: ReadonlySet<number>): CountEntry =>
  ({ ...entry, numbers: entry.numbers.map((number) => (marks.has(number.mark) ? { ...number, unanswered: true } : number)) });
/** They never left, and had not before either (`marks`). */
export const asNeverSent = (entry: CountEntry, marks: ReadonlySet<number>): CountEntry =>
  ({ ...entry, numbers: entry.numbers.map((number) => (marks.has(number.mark) ? { ...number, unanswered: undefined } : number)) });

const YOUNG_MS = 60_000;
const READ_AGAIN_MS = 5 * 60_000;
/** Whether the count is read before these go out. Somebody can have counted the same meanwhile, here or on another phone: of a number that has waited, and after a while of any. */
export const isToLookFirst = (numbers: readonly KeptNumber[], readAt: number | undefined, now: number): boolean =>
  readAt === undefined || now < readAt || now - readAt > READ_AGAIN_MS || (now - readAt > YOUNG_MS && numbers.some(({ at, unanswered }) => unanswered === true || now - at > YOUNG_MS));

const timeOf = (at: number | string): string => timeOn(companyToday(), new Date(at).toISOString());

const twiceWords = (other: { quantity: number; at: string }, { quantity, at }: Pick<KeptNumber, 'quantity' | 'at'>): string =>
  `You counted ${other.quantity} on another phone at ${timeOf(other.at)}, and ${quantity ?? 0} on this one at ${timeOf(at)}. Which one counts?`;
const laterWords = (code: string, name: string | null | undefined, other: { quantity: number; at: string }, { quantity, at }: Pick<KeptNumber, 'quantity' | 'at'>): string =>
  `${code}: ${name ?? 'Somebody else'} counted ${other.quantity} at ${timeOf(other.at)}. Your ${quantity ?? 0} from ${timeOf(at)} is later, so it counts.`;

/**
 * Compares what is to go out with the count as the server has it now. The server itself lets the later one of two people stand. Of one person it takes whatever arrives last, so their
 * number from another phone would go without a word: then they are asked. `ahead`: so many milliseconds the clock of the server is ahead of that of this phone.
 */
export function comparedWith(entry: CountEntry, count: Pick<Stocktake, 'items' | 'people'>, me: string, ahead: number): CountEntry {
  const itemOf = new Map(count.items.map((item) => [item.id, item]));
  const told: string[] = [];
  const numbers = entry.numbers.map((number): KeptNumber => {
    const item = itemOf.get(number.itemId);
    const { quantity, saw, tried = [], at, code, state } = number;
    if (state !== 'waiting' || quantity === undefined || !item?.countedAt || item.countedAt === saw) return number;
    const { countedAt, countedQty, countedById } = item;
    const isLater = Date.parse(countedAt) > at + ahead;
    // One of this phone, whose answer was lost.
    if (countedById === me && tried.includes(countedQty)) return { ...number, saw: countedAt };
    if (countedQty === quantity) return { ...number, saw: countedAt };
    const other = { quantity: countedQty, at: countedAt };
    if (countedById === me) return { ...number, state: 'twice', words: twiceWords(other, number), theirs: other };
    // The server refuses it, with the name.
    if (isLater) return number;
    told.push(laterWords(code, count.people.find(({ id }) => id === countedById)?.name, other, number));
    return { ...number, saw: countedAt };
  });
  return { ...entry, numbers, told: [...entry.told, ...told] };
}

/** Which one of two numbers of the same person counts. */
export function withChoice(entry: CountEntry, itemId: string, isThisPhone: boolean): CountEntry {
  const other = entry.numbers.find((number) => number.itemId === itemId)?.theirs;
  const isGone = other?.goneAt !== undefined;
  if (!isThisPhone && !isGone) return { ...entry, numbers: without(entry.numbers, itemId) };
  const turn = entry.turn + 1;
  return change({ ...entry, turn }, itemId, ({ theirs: _theirs, words: _words, ...number }): KeptNumber => ({
    ...number,
    mark: turn,
    state: 'waiting',
    ...(isGone ? {} : { saw: other?.at ?? number.saw }),
    // It goes back there, as it was counted. The documents of this phone say nothing about it.
    ...(!isThisPhone && other ? { quantity: other.quantity, at: other.goneAt ?? number.at, after: [] } : {}),
  }));
}

// What came back

export type LineEnd = 'saved' | 'older' | 'again' | 'gone' | 'refused';
/** `before`: the number that stood there until now. An older server does not say it. */
export type LineAnswer = { itemId: string; end: LineEnd; message?: string; item?: StocktakeItem; before?: { quantity: number; at: string; byId: string | null; by: string | null } };

const yours = ({ quantity, at }: KeptNumber): string => (quantity === undefined ? 'What you wrote was not taken.' : `Your ${quantity} from ${timeOf(at)} was not taken.`);

function afterAnswer(number: KeptNumber, { end, message, item }: LineAnswer): KeptNumber | null {
  const { unanswered: _unanswered, tried: _tried, ...known } = number;
  if (end === 'saved' || (end === 'older' && item?.countedQty === number.quantity)) return null;
  if (end === 'older' || end === 'gone') return { ...known, state: end, words: `${(message ?? 'No longer in this count').replace(/\.$/, '')}. ${yours(number)}` };
  return { ...known, state: end, words: message ?? 'Count this one again.' };
}

/**
 * `sent`: what went out, as it was then. Somebody can have counted the same a moment before, when the count that this phone has was read already: a number of somebody else that
 * was replaced is told, and about one of the same person they are asked. `ahead`: as above.
 */
export function withAnswers(entry: CountEntry, sent: readonly KeptNumber[], answers: readonly LineAnswer[], { me, ahead }: { me: string; ahead: number }): CountEntry {
  const told: string[] = [];
  const sentOf = new Map(sent.map((number) => [number.itemId, number]));
  const answerOf = new Map(answers.map((answer) => [answer.itemId, answer]));
  const numbers = entry.numbers.flatMap((number) => {
    const answer = answerOf.get(number.itemId);
    const gone = sentOf.get(number.itemId);
    if (!answer || !gone) return [number];
    const { before, end } = answer;
    const now = { ...number, tried: undefined, unanswered: undefined, saw: answer.item?.countedAt ?? number.saw };
    const isNews = end === 'saved' && before !== undefined && before.at !== gone.saw && before.quantity !== gone.quantity && before.quantity !== number.quantity && !(before.byId === me && gone.tried?.includes(before.quantity));
    if (isNews && before.byId === me) return [{ ...now, state: 'twice' as const, words: twiceWords(before, number), theirs: { quantity: before.quantity, at: before.at, goneAt: Date.parse(before.at) - ahead } }];
    if (isNews) told.push(laterWords(number.code, before.by, before, gone));
    // It was counted again while this one was on its way. The one before is on the server, and no news.
    return number.mark === gone.mark ? (afterAnswer(number, answer) ?? []) : [now];
  });
  return { ...entry, numbers, told: [...entry.told, ...told] };
}

/** Another count holds these products: theirs stay until the person has decided, and the others go on. Null when none of them is here. */
export function withClashes(entry: CountEntry, clashes: readonly { productId: string; productCode: string; sessionNumber: string }[]): CountEntry | null {
  const held = new Map(clashes.map((clash) => [clash.productId, clash]));
  if (!entry.numbers.some(({ state, productId }) => state === 'waiting' && held.has(productId))) return null;
  return {
    ...entry,
    numbers: entry.numbers.map((number): KeptNumber => {
      const clash = held.get(number.productId);
      return clash && number.state === 'waiting' ? { ...number, state: 'refused', words: `${clash.productCode} is being counted in ${clash.sessionNumber}.` } : number;
    }),
  };
}

/** Takes out what stands on the server already, for a count that takes nothing any more: its answer was lost. */
export function withoutSaved(entry: CountEntry, count: Pick<Stocktake, 'items'>, me: string): CountEntry {
  const mine = new Map(count.items.flatMap((item) => (item.countedById === me ? [[item.id, item.countedQty] as const] : [])));
  return { ...entry, numbers: entry.numbers.filter(({ itemId, quantity }) => quantity === undefined || mine.get(itemId) !== quantity) };
}

// How it stands

/** What keeps the count from being submitted: without these a line would go in as 0, or with another number. */
export const openNumbers = (entry: CountEntry | undefined): KeptNumber[] => (entry?.numbers ?? []).filter((number) => !isOver(number));
export const isEmptyEntry = ({ numbers, told }: CountEntry): boolean => numbers.length === 0 && told.length === 0;

const many = (count: number, one: string, more: string): string => `${count} ${count === 1 ? one : more}`;
/** "12 numbers wait on this phone." */
export const waitingWords = (count: number): string => `${many(count, 'number waits', 'numbers wait')} on this phone.`;
export const holdWords = ({ kind, at, end }: MadeBefore): string =>
  `Waits for your ${kind} from ${timeOf(at)}, ${end === 'fix' ? 'which needs fixing' : end === 'draft' ? 'which is only saved as a draft' : 'which is not on this phone any more'}.`;

const CLOSED: Record<string, string> = { PENDING_APPROVAL: 'was submitted', APPROVED: 'was approved', POSTED: 'was posted', CANCELLED: 'was cancelled' };
/** "SC-0012 was submitted at 14:10." */
export function closedWords(number: string, status: string, submittedAt: string | null = null): string {
  const at = status === 'PENDING_APPROVAL' && submittedAt ? ` at ${timeOf(submittedAt)}` : '';
  return `${number} ${CLOSED[status] ?? 'is not being counted any more'}${at}.`;
}
/** Beside the words above. */
export const notInIt = (count: number): string => `${many(count, 'number from this phone is', 'numbers from this phone are')} not in it.`;
/** Nothing of it can be sent any more, whatever happens. */
export const isOverForGood = ({ stop }: CountEntry): boolean => stop?.status === 'POSTED' || stop?.status === 'CANCELLED';

/** Why the count cannot be submitted yet, or null. */
export function submitProblem(entry: CountEntry | undefined): string | null {
  const open = openNumbers(entry);
  if (open.length === 0) return null;
  const toSettle = open.filter((number) => number.state !== 'waiting' || heldBy(number)).length;
  const sentFirst = open.flatMap(({ after = [] }) => after).find(({ end }) => end === undefined);
  return toSettle > 0
    ? `${many(toSettle, 'number of this phone needs', 'numbers of this phone need')} you first. Go back to counting to see ${toSettle === 1 ? 'it' : 'them'}.`
    : `${waitingWords(open.length)} Without ${open.length === 1 ? 'it the line' : 'them their lines'} would go in as 0. ${sentFirst ? `Your ${sentFirst.kind} from ${timeOf(sentFirst.at)} has to be sent first: look in “Not sent yet”.` : 'Try again in a moment.'}`;
}

/** As one of all the things that wait on the phone (lib/waiting-rules). */
export const asWaitingRow = ({ userId, companyId }: Pick<CountEntry, 'userId' | 'companyId'>, number: KeptNumber | null): WaitingRow => ({
  owner: `${userId}:${companyId}`,
  companyId: companyId === NO_COMPANY ? undefined : companyId,
  state: !number || isOver(number) ? 'done' : number.state === 'waiting' ? 'pending' : 'conflict',
  unanswered: number?.unanswered === true,
});
/** For somebody without a company, as in the queue of receipts and issues. */
export const NO_COMPANY = 'none';

/** The count with the numbers of this phone in it. The system quantity of the one before says nothing about them. */
export function laidOver(count: Stocktake, entry: CountEntry | undefined, me: string | undefined): Stocktake {
  const waiting = new Map((entry?.numbers ?? []).flatMap((number) => (number.state === 'waiting' ? [[number.itemId, number] as const] : [])));
  if (waiting.size === 0) return count;
  const items = count.items.map((item): StocktakeItem => {
    const number = waiting.get(item.id);
    if (!number) return item;
    const { quantity, notes, serials, at } = number;
    const isSame = item.counted && item.countedQty === quantity;
    return {
      ...item,
      ...(quantity === undefined || isSame ? {} : { counted: true, countedQty: quantity, countedAt: new Date(at).toISOString(), countedById: me ?? null, expectedQty: null }),
      ...(notes === undefined ? {} : { notes: notes || null }),
      ...(serials === undefined ? {} : { serialNumbers: serials }),
    };
  });
  return { ...count, items, countedCount: items.filter(({ counted }) => counted).length };
}

/** The count once these lines were answered. */
export function withSavedItems(count: Stocktake, items: readonly StocktakeItem[], status?: string): Stocktake {
  const saved = new Map(items.map((item) => [item.id, item]));
  const next = count.items.map((item) => saved.get(item.id) ?? item);
  return { ...count, ...(status ? { status } : {}), items: next, countedCount: next.filter(({ counted }) => counted).length };
}

// The sheet

/** An entry of the phone's store that is too large cannot be read back. */
export const MOST_SHEET_BYTES = 800_000;
export const TOO_LARGE_WORDS = 'This count is too large to keep on the phone. Count it with a signal, or one category at a time.';
export const BROKEN_WORDS = 'What was counted on this phone before cannot be read, so nothing can be counted or submitted here. Open the app again, or use another phone.';
export const NOT_HERE_WORDS = 'Open and start this count once with a signal. Then it also works without one.';

const VERSION = 1;
type Line = [id: string, productId: string, code: string, description: string, uom: string, isSerialised: 0 | 1, isToRecount: 0 | 1, quantity: number | null, at: string | null, by: string | null, notes: string | null, expected: number | null, serials: string[]];

/** A count as it is written to the phone. */
export function packedSheet({ items, clashes: _clashes, ...head }: Stocktake, readAt: number): string {
  const lines = items.map((item): Line => [
    item.id, item.productId, item.productCode, item.description, item.uom, item.isSerialised ? 1 : 0, item.recountRequired ? 1 : 0, item.counted ? item.countedQty : null,
    item.countedAt, item.countedById, item.notes, item.expectedQty, item.serialNumbers,
  ]);
  return JSON.stringify({ v: VERSION, readAt, head, lines });
}

/** Null: one of another version of the app, or nothing that can be read. */
export function openedSheet(text: string | null): { count: Stocktake; readAt: number } | null {
  if (!text) return null;
  try {
    const { v, readAt, head, lines } = JSON.parse(text) as { v?: unknown; readAt?: unknown; head?: Omit<Stocktake, 'items' | 'clashes'>; lines?: Line[] };
    if (v !== VERSION || typeof readAt !== 'number' || !head || !Array.isArray(lines)) return null;
    const items = lines.map(([id, productId, productCode, description, uom, isSerialised, isToRecount, quantity, countedAt, countedById, notes, expectedQty, serialNumbers]): StocktakeItem => ({
      id, productId, productCode, description, uom, isSerialised: isSerialised === 1, recountRequired: isToRecount === 1, countedQty: quantity ?? 0, counted: quantity !== null, countedAt, countedById, notes, expectedQty, serialNumbers, flag: null, approvalReason: null, approvalNote: null,
    }));
    return { count: { ...head, items, clashes: [] }, readAt };
  } catch {
    return null;
  }
}

/** So many counts stay on the phone, and so much of them together. */
const MOST_SHEETS = 5;
export type SheetSize = { countId: string; readAt: number; bytes: number; isInUse: boolean };
/** Which sheets make room, so that this one fits: the ones with numbers that wait go last, and of the others the oldest first. */
export function sheetsToDrop(others: readonly SheetSize[], bytes: number): string[] {
  const ranked = [...others].sort((one, other) => Number(other.isInUse) - Number(one.isInUse) || other.readAt - one.readAt);
  let total = bytes;
  let kept = 1;
  return ranked.flatMap(({ countId, bytes: size }) => {
    if (kept < MOST_SHEETS && total + size <= MOST_SHEET_BYTES) {
      total += size;
      kept += 1;
      return [];
    }
    return [countId];
  });
}
export const sizeOf = textBytes;
