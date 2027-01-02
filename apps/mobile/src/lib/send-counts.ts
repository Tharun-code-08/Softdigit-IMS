/**
 * The phone's side of lib/count-sheet: takes the numbers that somebody counts, and sends them, many in one request. Nothing else sends them. It runs whenever
 * anything that waits is sent (hooks/use-waiting-work), and right after a number was entered.
 *
 * The receipts and issues of this phone go first. A number that was counted after one of them waits for it: compared with a stock that lacks those goods,
 * it would show a difference that there is not.
 */
import { api } from '@/api/client';
import { fetchMobileConfig, mobileConfigKey, type MobileConfig } from '@/hooks/use-mobile-config';
import { whenConfirmed } from '@/lib/auth/confirmed';
import { CountNumbers, type CountOf } from '@/lib/count-numbers';
import {
  asNeverSent, asSent, asUnanswered, BROKEN_WORDS, closedWords, comparedWith, draftsBefore, emptyEntry, heldBy, isAfterOne, isOverForGood, isToLookFirst, nextNumbers, NO_COMPANY, openNumbers, submitProblem, withAnswers, withChoice, withClashes, withDocuments, withDraft,
  withEntered, withoutSaved, withSavedItems, type CountEntry, type Entered, type KeptNumber, type LineAnswer, type LineEnd,
} from '@/lib/count-sheet';
import { countSheets } from '@/lib/count-store';
import { unwrapData } from '@/lib/envelope';
import { describeError, NotSentError, refusalDetails } from '@/lib/errors';
import { worksOnlyForHr } from '@/lib/hr/who';
import { inShop } from '@/lib/in-shop';
import { isOnline } from '@/lib/network';
import { sendFate, visibleRows } from '@/lib/offline-queue';
import { queryClient } from '@/lib/query-client';
import { stockCountKeys, waitingKeys } from '@/lib/query-keys';
import { workStorage } from '@/lib/room';
import { serverCan } from '@/lib/server-can';
import { clashesFromError, countTitle, isCountable, toStocktakeItem, type Stocktake, type StocktakeItem } from '@/lib/stock-count';
import { aheadOf, readCountAndClock } from '@/lib/stock-count-read';
import { tellRefusal } from '@/lib/waiting-news';
import { onDocumentsSent, syncWarehouseQueue, warehouseQueue } from '@/lib/warehouse-queue';
import { useAuthStore, type AuthUser } from '@/store/authStore';
import { currentChoice } from '@/store/workingShopStore';

/** The one list of numbers that wait. */
export const countNumbers = new CountNumbers(workStorage, 'count-lines-v1', () => void queryClient.invalidateQueries({ queryKey: waitingKeys.all }));
countSheets.isInUse = (countId) => countNumbers.all().some((entry) => entry.countId === countId && openNumbers(entry).length > 0);

/** A count that takes nothing just now, such as one that was submitted, is asked about again after this time: it can have been sent back. */
const ASKED_AGAIN_MS = 15 * 60_000;
/** The same for a receipt that is only a draft: somebody can have posted it. */
const DRAFT_ASKED_MS = 5 * 60_000;
const NOT_NOW = 'You are offline. What you have counted is kept on this phone.';

type Here = { user: AuthUser; userId: string; companyId: string };
function signedIn(): Here | null {
  const user = useAuthStore.getState().user;
  return user && { user, userId: user.id, companyId: user.companyId ?? NO_COMPANY };
}
const isHere = ({ userId, companyId }: Pick<CountOf, 'userId' | 'companyId'>): boolean => {
  const now = signedIn();
  return now?.userId === userId && now.companyId === companyId;
};
const entriesOf = (of: Pick<CountOf, 'userId' | 'companyId'>): CountEntry[] => countNumbers.all().filter((entry) => entry.userId === of.userId && entry.companyId === of.companyId);
/** This count, for whoever is signed in. */
function countOf(countId: string): CountOf | null {
  const here = signedIn();
  return here && { userId: here.userId, companyId: here.companyId, countId };
}
const changeHere = async (countId: string, apply: (entry: CountEntry) => CountEntry | undefined): Promise<void> => {
  const of = countOf(countId);
  if (of) await countNumbers.change(of, (entry) => entry && apply(entry));
};

/** What this person has counted in the company that is open and the server does not have, or what they are to know of it. */
export async function countsHere(): Promise<CountEntry[]> {
  await countNumbers.open();
  const here = signedIn();
  return here ? entriesOf(here) : [];
}
export function entryOf(countId: string): CountEntry | undefined {
  const of = countOf(countId);
  return of ? countNumbers.get(of) : undefined;
}

const watched = new Set<string>();
/** Whoever looks at this count sees there what was not taken. Answers how to stop. */
export function watchCount(countId: string): () => void {
  watched.add(countId);
  // A draft that it waits for can have been posted or deleted on the page that lay over it.
  draftAskedAt.clear();
  void sendCounts().catch(() => undefined);
  return () => void watched.delete(countId);
}
const tellOf = ({ countId, number }: CountEntry, words = `Some numbers of ${number} need you.`): void => (watched.has(countId) ? undefined : tellRefusal(words));

/** The memory has it also when the phone has no room to write it down, and that keeps nothing from being sent. */
const note = (of: CountOf, apply: (entry: CountEntry) => CountEntry): Promise<void> => countNumbers.change(of, (entry) => entry && apply(entry)).catch(() => undefined);

// What the person does

/**
 * Puts a number, a note or serial numbers on a line. It is on the phone first, and goes out at once if it can. `item`: the line as the server has it, as far as the phone
 * knows. Throws when it could not be written down: it is sent all the same, and is lost only when the app is closed before.
 */
export async function enterOnCount(count: Stocktake, item: StocktakeItem, entered: Entered): Promise<void> {
  const here = signedIn();
  if (!here) throw new NotSentError('Sign in again.');
  const { userId, companyId } = here;
  const now = Date.now();
  const written = countNumbers.change({ userId, companyId, countId: count.id }, (entry) => withEntered(entry ?? emptyEntry(count, countTitle(count), { userId, companyId }), item, entered, now));
  try {
    await written;
  } finally {
    void followDocuments().then(() => sendCounts()).catch(() => undefined);
  }
}

/** Sends the numbers also while the receipt that they wait for needs something. */
export async function sendAllTheSame(countId: string): Promise<void> {
  await changeHere(countId, (entry) => ({ ...entry, numbers: entry.numbers.map((number) => (heldBy(number) ? { ...number, isLet: true } : number)) }));
  await sendCounts({ isAsked: true });
}
/** Which of two numbers of the same person counts. */
export async function chooseNumber(countId: string, itemId: string, isThisPhone: boolean): Promise<void> {
  await changeHere(countId, (entry) => withChoice(entry, itemId, isThisPhone));
  await sendCounts();
}
/** Takes a number off the phone, or all of a count. They are on the server only if it has answered for them. */
export const deleteNumbers = (countId: string, itemId?: string): Promise<void> =>
  changeHere(countId, (entry) => (itemId === undefined ? undefined : { ...entry, numbers: entry.numbers.filter((number) => number.itemId !== itemId) }));
/** The person has read what there was to say. */
export const seenOnCount = (countId: string): Promise<void> => changeHere(countId, (entry) => ({ ...entry, told: [], numbers: openNumbers(entry) }));
/** The count is being counted again, as its page has just read: what had to wait for that goes out. */
export async function countGoesOn(countId: string): Promise<void> {
  if (entryOf(countId)?.stop?.kind !== 'closed') return;
  await changeHere(countId, ({ stop: _stop, ...entry }) => entry);
  await sendCounts();
}

/** Sends all of a count before it is submitted. Null when nothing of it waits any more, and else why it cannot be submitted yet. */
export async function sendBeforeSubmit(countId: string): Promise<string | null> {
  try {
    await sendCounts({ isAsked: true, withDocuments: true });
  } catch (error) {
    if (countNumbers.isBroken) return BROKEN_WORDS;
    // That of another count is no reason.
    const problem = submitProblem(entryOf(countId));
    if (!countNumbers.isReady) return describeError(error).message;
    return problem && `${problem} ${describeError(error).message}`;
  }
  return submitProblem(entryOf(countId));
}

// The documents before them

/** Looks in the queue for the receipts and issues that numbers wait for. While it cannot be read, those numbers wait. */
async function followDocuments(): Promise<void> {
  const isToFollow = ({ state, quantity, after }: KeptNumber) => state === 'waiting' && quantity !== undefined && (after === undefined || after.some(({ end }) => end !== 'posted'));
  if (!countNumbers.all().some(({ numbers }) => numbers.some(isToFollow))) return;
  const rows = await warehouseQueue.list().catch(() => null);
  if (!rows) return;
  for (const { userId, companyId, countId } of [...countNumbers.all()]) {
    await note({ userId, companyId, countId }, (entry) => withDocuments(entry, visibleRows(rows, userId, companyId)));
  }
}
// A finished row does not say any more what was in it, and goes after a while: what became of it is written down at once.
warehouseQueue.onChange(() => void followDocuments().catch(() => undefined));
onDocumentsSent(() => void sendCounts().catch(() => undefined));

const draftAskedAt = new Map<string, number>();
/** A draft is posted from its own page, here or elsewhere, and the queue has finished with it. */
async function lookAtDrafts(here: Here, isAsked: boolean): Promise<void> {
  for (const { kind, id, shopId } of draftsBefore(entriesOf(here))) {
    if (!isAsked && Date.now() - (draftAskedAt.get(id) ?? 0) < DRAFT_ASKED_MS) continue;
    draftAskedAt.set(id, Date.now());
    const found = await api.get(kind === 'receipt' ? `/goods-receipts/${id}` : `/goods-issues/${id}`, { headers: inShop(shopId) }).then(
      ({ data }) => ({ isThere: true, isPosted: unwrapData<{ status?: string }>(data).status === 'POSTED' }),
      (error: unknown) => (describeError(error).status === 404 ? { isThere: false, isPosted: false } : null),
    );
    if (!found) continue;
    for (const { userId, companyId, countId } of entriesOf(here)) await note({ userId, companyId, countId }, (entry) => withDraft(entry, id, found));
  }
}

// Sending

type Ask = { /** Somebody has pressed a button: nothing is left for later. */ isAsked?: boolean; /** The receipts and issues are sent before. */ withDocuments?: boolean };

/** Whether something of a count can go out now. */
const isDue = (entry: CountEntry, isAsked: boolean): boolean =>
  nextNumbers(entry).length > 0 && !isOverForGood(entry) && (!entry.stop || isAsked || Math.abs(Date.now() - entry.stop.at) > ASKED_AGAIN_MS);

async function canTakeLines(user: AuthUser): Promise<boolean> {
  const choice = currentChoice(user);
  const queryKey = mobileConfigKey(user, choice);
  const settings = queryClient.getQueryData<MobileConfig>(queryKey) ?? (await queryClient.fetchQuery<MobileConfig>({ queryKey, queryFn: () => fetchMobileConfig(user, choice), retry: false }));
  return serverCan(settings, 'count-lines');
}

async function round({ isAsked = false, withDocuments: isWithDocuments = false }: Ask): Promise<void> {
  // As the app opens, a role from before says nothing about what they may send now.
  await whenConfirmed();
  await countNumbers.open();
  const here = signedIn();
  if (!here || worksOnlyForHr(here.user) || !entriesOf(here).some((entry) => entry.numbers.some(({ state }) => state === 'waiting'))) return;
  await followDocuments();
  if (!isOnline()) throw new NotSentError(NOT_NOW);
  const waitsForOne = entriesOf(here).some(({ numbers }) => numbers.some((number) => number.state === 'waiting' && number.quantity !== undefined && isAfterOne(number)));
  if (isWithDocuments && waitsForOne) {
    await syncWarehouseQueue().catch(() => undefined);
    await followDocuments();
  }
  await lookAtDrafts(here, isAsked);
  const due = entriesOf(here).filter((entry) => isDue(entry, isAsked));
  if (due.length === 0 || !(await canTakeLines(here.user))) return;
  let problem: unknown;
  for (const { userId, companyId, countId } of due) {
    try {
      await sendCount({ userId, companyId, countId });
    } catch (error) {
      problem ??= error;
      // Nothing else will get through either.
      if (sendFate(error) === 'stop') break;
    }
  }
  void queryClient.invalidateQueries({ queryKey: stockCountKeys.lists() });
  if (problem) throw problem;
}

/** The count as the server has it, as far as the phone knows, and when this one was read: what was put into it since says nothing of what others have counted. */
function knownCount(countId: string): { count: Stocktake; readAt: number; ahead: number } | null {
  const shown = queryClient.getQueryState<Stocktake>(stockCountKeys.detail(countId));
  const known = shown?.data ? { count: shown.data, readAt: shown.dataUpdatedAt } : countSheets.get(countId);
  const ahead = aheadOf(countId);
  return known && ahead !== undefined ? { count: known.count, readAt: known.readAt, ahead } : null;
}

/** Puts what was answered into the count that is open and into the one on the phone. */
async function putIntoCount(countId: string, items: readonly StocktakeItem[], status: string): Promise<void> {
  countSheets.change(countId, items, status);
  const queryKey = stockCountKeys.detail(countId);
  const shown = queryClient.getQueryState<Stocktake>(queryKey);
  // Read for the first time just now, maybe from before these numbers arrived.
  if (!shown?.data) return void queryClient.invalidateQueries({ queryKey });
  await queryClient.cancelQueries({ queryKey, exact: true });
  // It is as old as before: what others count is not in it.
  queryClient.setQueryData<Stocktake>(queryKey, (count) => count && withSavedItems(count, items, status), { updatedAt: shown.dataUpdatedAt });
}

type RawLine = {
  itemId: string; end: LineEnd; message?: string; item?: Record<string, unknown>; before?: { countedQty: string | number; countedAt: string | null; countedById: string | null; countedBy: string | null };
};
/** Sends the numbers of one count, as many requests as it takes. Throws when it is not known what became of them. */
async function sendCount(of: CountOf): Promise<void> {
  const sent = new Set<number>();
  const change = (apply: (entry: CountEntry) => CountEntry) => note(of, apply);
  const { countId, userId } = of;
  let hasGone = false;
  const toldBefore = countNumbers.get(of)?.told.length ?? 0;
  const known = new Set((countNumbers.get(of)?.numbers ?? []).flatMap(({ state, mark }) => (state === 'waiting' ? [] : [mark])));
  for (;;) {
    const entry = countNumbers.get(of);
    const first = entry ? nextNumbers(entry, sent) : [];
    if (!entry || first.length === 0 || !isHere(of)) break;

    let on = knownCount(countId);
    if (!on || isToLookFirst(first, on.readAt, Date.now())) {
      const { count, ahead } = await readCountAndClock(countId, entry.shopId).catch((error: unknown) => refusedOr(of, error));
      if (!isHere(of) || !count) return;
      queryClient.setQueryData(stockCountKeys.detail(countId), count);
      if (!isCountable(count.status)) return closed(of, count.status, count);
      on = { count, ahead, readAt: Date.now() };
    }
    const now = on;
    await change(({ stop: _stop, ...rest }) => comparedWith(rest, now.count, userId, now.ahead));
    const numbers = nextNumbers(countNumbers.get(of) ?? entry, sent);
    if (numbers.length === 0) break;

    // Written before they leave, for an app that is closed while they are on their way.
    const never = new Set(numbers.flatMap(({ mark, unanswered }) => (unanswered ? [] : [mark])));
    await change((rest) => asUnanswered(rest, never));
    await countNumbers.written();
    if (!isHere(of)) return void (await change((rest) => asNeverSent(rest, never)));
    let answer: { status: string; lines: RawLine[] };
    try {
      const at = Date.now();
      answer = unwrapData((await api.post(`/stocktakes/${countId}/lines`, { lines: numbers.map((number) => asSent(number, at)) }, { headers: inShop(entry.shopId) })).data);
    } catch (error) {
      if (error instanceof NotSentError) await change((rest) => asNeverSent(rest, never));
      if (describeError(error).code === 'COUNT_CLOSED') {
        const after = await readCountAndClock(countId, entry.shopId).catch(() => null);
        return closed(of, after?.count.status ?? String(refusalDetails(error).status), after?.count);
      }
      const clashes = clashesFromError((error as { response?: { data?: unknown } }).response?.data);
      const current = countNumbers.get(of);
      const settled = clashes && current ? withClashes(current, clashes) : null;
      if (!settled) {
        await refusedOr(of, error);
        return;
      }
      await change(() => settled);
      // The others go again. What was saved before the refusal stands, and saving it twice changes nothing.
      continue;
    }
    numbers.forEach(({ mark }) => sent.add(mark));
    const lines = answer.lines.map(({ item, before, ...line }): LineAnswer => ({
      ...line,
      ...(item ? { item: toStocktakeItem(item) } : {}),
      ...(before?.countedAt ? { before: { quantity: Number(before.countedQty), at: before.countedAt, byId: before.countedById, by: before.countedBy } } : {}),
    }));
    await putIntoCount(countId, lines.flatMap(({ item }) => item ?? []), answer.status);
    await change((rest) => withAnswers(rest, numbers, lines, { me: userId, ahead: now.ahead }));
    hasGone ||= lines.some(({ end }) => end === 'gone');
  }
  const left = countNumbers.get(of);
  if (left && left.numbers.some(({ state, mark }) => state !== 'waiting' && !known.has(mark))) tellOf(left);
  else if (left && left.told.length > toldBefore) tellOf(left, `Somebody else has counted the same in ${left.number}.`);
  // Products were taken out of it.
  if (hasGone) void queryClient.invalidateQueries({ queryKey: stockCountKeys.detail(countId) });
}

/** After a clear no the numbers stay until somebody decides, such as for a count that the person may not count any more. Without an answer it throws. */
async function refusedOr(of: CountOf, error: unknown): Promise<{ count: null; ahead: 0 }> {
  const fate = sendFate(error);
  if (error instanceof NotSentError || fate === 'stop' || fate === 'wait') throw error;
  const { message, status } = describeError(error);
  const words = status === 404 ? 'This count is not there any more.' : message;
  const isNews = countNumbers.get(of)?.stop?.words !== words;
  await note(of, (entry) => ({ ...entry, stop: { kind: 'refused', words, at: Date.now() } }));
  const entry = countNumbers.get(of);
  if (entry && isNews) tellOf(entry, `The numbers of ${entry.number} were not accepted.`);
  return { count: null, ahead: 0 };
}

/** Nothing is counted in it any more. `count`: as it is now, where it could be read. */
async function closed(of: CountOf, status: string, count: Stocktake | undefined): Promise<void> {
  if (count) queryClient.setQueryData(stockCountKeys.detail(of.countId), count);
  const isNews = countNumbers.get(of)?.stop?.status !== status;
  await note(of, (entry) => {
    const words = closedWords(entry.number, status, count?.submittedAt);
    // Some can have arrived before, and their answer was lost.
    return { ...(count ? withoutSaved(entry, count, of.userId) : entry), stop: { kind: 'closed', status, words, at: Date.now() } };
  });
  const entry = countNumbers.get(of);
  if (entry && isNews) tellOf(entry, `${entry.stop?.words ?? ''} Numbers from this phone are not in it.`.trim());
}

let asked: Ask = {};
let running: Promise<void> | null = null;
let next: Promise<void> | null = null;
/**
 * Sends the numbers that wait in the company that is open. One round at a time: whoever asks while one runs gets the one after it. Throws when it is not known whether
 * something was sent, for whoever has pressed a button.
 */
export function sendCounts(ask: Ask = {}): Promise<void> {
  asked = { isAsked: asked.isAsked || ask.isAsked, withDocuments: asked.withDocuments || ask.withDocuments };
  if (!running) {
    const now = asked;
    asked = {};
    running = round(now)
      .then(
        () => countNumbers.setStuck(false),
        (error: unknown) => {
          countNumbers.setStuck(true);
          throw error;
        },
      )
      .finally(() => {
        running = null;
      });
    return running;
  }
  next ??= running
    .catch(() => undefined)
    .then(() => {
      next = null;
      return sendCounts();
    });
  return next;
}
