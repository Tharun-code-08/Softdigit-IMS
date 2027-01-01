import type { Ionicons } from '@expo/vector-icons';
import { describeError, NotSentError, type Refusal } from '@/lib/errors';
import { classifySaveError, STILL_OFFLINE } from '@/lib/save-once';

/**
 * One step on a record: confirming an order, posting a receipt, closing a shift. After a failure the record is read again and
 * says what became of it, so that a lost answer does not read as a refusal, and a step that somebody else was faster with does
 * not read as one's own. Pure rules, tested in step-rules.test.ts; hooks/use-step takes the steps.
 */

/** What the record says about a step. `done`: it stands as asked. `other`: it is over, though not as asked. `open`: it is as before. */
export type Standing = 'open' | 'done' | 'other';

/** Asked before a step, and named after the thing: "Post receipt GR-118?". */
export type Question = { title: string; message?: string; confirmLabel: string; cancelLabel?: string; tone?: 'primary' | 'danger'; icon?: keyof typeof Ionicons.glyphMap };

/** What a step says and how it is looked up, in the file of its kind (lib/kit/actions). */
export type StepRules<T> = {
  /** Left out: it is done at the tap. */
  ask?: (record: T) => Question;
  /** "Order SO-0012 confirmed" */
  done: (record: T) => string;
  /**
   * Left out: nothing in the record shows it, such as an email, so there is nothing to look up. Null: the record is gone. Where something was typed it is more than the status: the counted cash and who counted it, or else
   * the count of a colleague would pass for one's own.
   */
  stands?: (record: T | null) => Standing;
  /** Said for `other`: "This shift was already closed by somebody else." */
  other?: string;
  /**
   * It can happen more than once in the life of a record: an email, and what comes again after it was sent back, such as
   * submitting a count. Each time then has a key of its own, kept until an answer has come. With one key for all of them the
   * server would take the second time for the first, and send nothing.
   */
  isRepeatable?: boolean;
  /** "Confirm it’s you" is asked each time, also right after another step. */
  isFresh?: boolean;
  /** The record is gone with it, so it is not read again. */
  isLast?: boolean;
};

export type StepEnd =
  | { end: 'done' }
  | { end: 'other' }
  | { end: 'refused'; refusal: Refusal }
  /** `note`: what the last look came to. */
  | { end: 'unknown'; note: string | null };

export type StepDeps<T> = {
  /** Reads the record anew from the server. Null when it is gone. */
  reread: () => Promise<T | null>;
  stands: (record: T | null) => Standing;
};

export const STEP_OFFLINE = 'You’re offline. This works only while connected.';
export const STEP_UNKNOWN = {
  title: 'Not known yet',
  text: 'No answer came back, so it may or may not have happened. What you see here was read again: look at it before you go on.',
  /** For what the record does not show. The key stays the same until an answer has come. */
  withoutTrace: 'No answer came back, so it may or may not have happened. Trying again does not do it twice.',
  /** For who has left the page meanwhile. */
  away: 'No answer came back for what you did last. Look there whether it happened.',
} as const;

const NOTHING_YET = 'Nothing has changed yet. It may still be on its way.';

/** Signed out, not allowed, an app that is too old, too many tries: they say nothing about the record. */
const ABOUT_THE_PERSON: ReadonlySet<number | undefined> = new Set([401, 403, 426, 429]);

/**
 * Whether the server has said what became of the step. Not when nothing was sent, or when it only did not let the person in: an
 * earlier try without an answer is then as open as before.
 */
export const isAnswer = (end: StepEnd): boolean =>
  end.end === 'done' || end.end === 'other' || (end.end === 'refused' && end.refusal.status !== undefined && !ABOUT_THE_PERSON.has(end.refusal.status));

/** What became of a step that failed. `wasUnknown`: it was tried before, and no answer came back. */
export async function settleStep<T>(error: unknown, deps: StepDeps<T>, wasUnknown = false): Promise<StepEnd> {
  const refusal = describeError(error);
  if (error instanceof NotSentError || ABOUT_THE_PERSON.has(refusal.status)) return wasUnknown ? { end: 'unknown', note: refusal.message } : { end: 'refused', refusal };
  const isAnswered = classifySaveError(error, false).end !== 'unknown';
  const standing = await look(deps);
  if (standing === 'done' || standing === 'other') return { end: standing };
  return isAnswered ? { end: 'refused', refusal } : { end: 'unknown', note: null };
}

/** "Check" after a lost answer. */
export async function checkStep<T>(deps: StepDeps<T>, isOnline: () => boolean): Promise<StepEnd> {
  if (!isOnline()) return { end: 'unknown', note: STILL_OFFLINE };
  try {
    const standing = deps.stands(await deps.reread());
    return standing === 'open' ? { end: 'unknown', note: NOTHING_YET } : { end: standing };
  } catch (error) {
    return { end: 'unknown', note: `Couldn’t check. ${describeError(error).message}` };
  }
}

async function look<T>({ reread, stands }: StepDeps<T>): Promise<Standing> {
  try {
    return stands(await reread());
  } catch {
    return 'open';
  }
}

/** For a step that leads to one state, whoever takes it. Name the states after it too: a colleague can have gone on already. */
export const inState = (...codes: readonly string[]) => (record: { status: string } | null): Standing => (record !== null && codes.includes(record.status) ? 'done' : 'open');
/** For "Delete draft". */
export const isGone = (record: unknown): Standing => (record === null ? 'done' : 'open');
/** For rules without `stands`. */
export const nothingToSee = (): Standing => 'open';

/** The key of a step that happens once in the life of a record. The server answers a second one with the first. */
export const stepKey = (recordId: string, step: string) => `${recordId}:${step}`;

/** Trying again after a lost answer comes soon. What comes later than this is another time. */
export const SAME_TRY_MS = 15 * 60_000;

/** The keys of the steps that can happen more than once, by record and step: one for each time, and the same one until an answer has come (`isAnswer`). */
export class RepeatKeys {
  private kept = new Map<string, { key: string; since: number }>();

  constructor(private readonly makeKey: () => string, private readonly now: () => number = Date.now) {}

  /** `isOpen`: the page still says that no answer has come, so it is the same time however long ago that was. */
  take(step: string, isOpen = false): string {
    const before = this.kept.get(step);
    if (before && (isOpen || this.now() - before.since < SAME_TRY_MS)) return before.key;
    const key = this.makeKey();
    this.kept.set(step, { key, since: this.now() });
    return key;
  }

  /** An answer has come: the next time is another one. */
  drop(step: string): void {
    this.kept.delete(step);
  }
}
