import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { confirmAction } from '@/components/ConfirmSheet';
import { showToast } from '@/components/Toast';
import { useScreenOpen } from '@/hooks/use-screen-open';
import { obtainStepUpPass } from '@/lib/auth/step-up';
import { NotSentError, type Refusal } from '@/lib/errors';
import { haptics } from '@/lib/haptics';
import { checkStep, isAnswer, nothingToSee, RepeatKeys, settleStep, STEP_OFFLINE, STEP_UNKNOWN, stepKey, type Standing, type StepEnd, type StepRules } from '@/lib/kit/step-rules';
import { isOnline } from '@/lib/network';
import { searchKeys } from '@/lib/query-keys';
import { newSaveKey } from '@/lib/save-key';
import { idempotencyHeaders } from '@/lib/save-once';

/** One step on a record: its rules, from the file of its kind, and how it is sent. */
export type StepToTake<T, R> = {
  id: string;
  rules: StepRules<T>;
  /** Sends it with these headers: the key of the step, for a server that looks at it, and the pass where it was asked for. */
  send: (headers: Record<string, string>) => Promise<R>;
  /** In place of the words of the rules, when the answer says more, such as to whom something went. */
  said?: (result: R) => string;
  /**
   * Runs before the message, with the answer. It is not there when the step was found in the record. `isHere`: the person is still
   * on the page that asked. Who has gone on meanwhile is not moved.
   */
  onDone?: (result: R | null, isHere: boolean) => unknown;
};

/** `ignored`: nothing was done, as the person said no or another step is on its way. */
export type StepResult = StepEnd | { end: 'ignored' };

type Shown = {
  /** The step that is on its way. */
  busy: string | null;
  /** That one takes the record itself away. */
  isGoing: boolean;
  /** The words of the server, or of the page itself. */
  refusal: Refusal | null;
  /** No answer came back. `hasTrace`: one can look it up. `isStill`: the record, as it is now, does not say that it happened. `key`: of the step on this record. */
  unknown: { id: string; key: string; note: string | null; hasTrace: boolean; isStill: (record: unknown) => boolean } | null;
  /** Somebody else was faster with something else. */
  other: string | null;
};
const NOTHING: Shown = { busy: null, isGoing: false, refusal: null, unknown: null, other: null };
const OTHER = 'This was already done by somebody else. What stands here is how it is now.';

/** They outlive the page: whoever comes back after a lost answer and sends the email again sends it under the same key. */
const repeatKeys = new RepeatKeys(newSaveKey);

/**
 * The steps on the page of a record: confirm, post, cancel. One for the whole page, so that only one is on its way:
 *
 *   const step = useStep({ record: order, reread: () => rereadRecord(queryClient, soKeys.detail(id), () => readOrder(id)), onChanged: refreshLists });
 *   void step.take(order, { id: 'confirm', rules, send: (headers) => confirmOrder(id, headers) });
 *   <RecordPage step={step} … />
 *
 * It asks first, and sends nothing without a signal. After a failure the record is read again: when it stands as asked, it is
 * done. Without an answer the page says "Not known yet", in place of a pop-up (components/kit/StepNotes). Nothing is queued.
 */
export function useStep<T extends { id: string }>({ record, reread, onChanged }: {
  /** What the page shows now. A step without an answer is no longer open once the record says what became of it. */
  record: T | null | undefined;
  /** Reads the record anew from the server, and puts it on the page (lib/kit/reread). */
  reread: () => Promise<T | null>;
  /** After each step that was sent: lists and figures are read again. Not the record itself, which `reread` does, and not the search, which every step has read again. */
  onChanged?: () => unknown;
}) {
  const [shown, setShown] = useState<Shown>(NOTHING);
  // The state is drawn too late for a second quick tap.
  const isBusy = useRef(false);
  /** The last one that was sent, for "Check". */
  const last = useRef<{ id: string; isLast: boolean; stands: (record: T | null) => Standing; settle: (end: StepEnd) => Promise<StepResult> } | null>(null);
  const screenOpen = useScreenOpen();
  const latest = useRef({ reread, onChanged });
  latest.current = { reread, onChanged };
  const queryClient = useQueryClient();
  const readOthersAgain = () => {
    void latest.current.onChanged?.();
    void queryClient.invalidateQueries({ queryKey: searchKeys.all });
  };
  const isThere = useRef(true);
  useEffect(() => {
    isThere.current = true;
    return () => {
      isThere.current = false;
    };
  }, []);

  const show = (next: Partial<Shown>) => {
    if (isThere.current) setShown({ ...NOTHING, ...next });
  };
  const wasUnknown = (id: string) => shown.unknown?.id === id;

  async function finish<R>(now: T, { id, rules, said, onDone }: StepToTake<T, R>, end: StepEnd, result: R | null): Promise<StepResult> {
    if (end.end === 'unknown') {
      haptics.warning();
      const { stands } = rules;
      const isStill = (one: unknown) => stands === undefined || stands((one ?? null) as T | null) === 'open';
      show({ unknown: { id, key: stepKey(now.id, id), note: end.note, hasTrace: stands !== undefined, isStill } });
      if (!screenOpen()) showToast(STEP_UNKNOWN.away, 'error', 4000);
      return end;
    }
    if (rules.isRepeatable && isAnswer(end)) repeatKeys.drop(stepKey(now.id, id));
    if (end.end === 'refused') {
      show({ refusal: end.refusal });
      // When the person has gone on meanwhile, nobody sees the words over the button.
      if (!screenOpen()) showToast(end.refusal.message, 'error', 4000);
      return end;
    }
    if (end.end === 'other') {
      haptics.warning();
      show({ other: rules.other ?? OTHER });
      return end;
    }
    try {
      await onDone?.(result, screenOpen());
    } catch {
      // The step stands, whatever the page does next.
    }
    show({});
    showToast(result !== null && said ? said(result) : rules.done(now));
    return end;
  }

  /** Takes the step once its question is answered, and answers how it ended. */
  async function take<R>(now: T, step: StepToTake<T, R>): Promise<StepResult> {
    if (isBusy.current) return { end: 'ignored' };
    isBusy.current = true;
    const { id, rules, send } = step;
    const before = wasUnknown(id);
    const deps = { reread: () => latest.current.reread(), stands: rules.stands ?? nothingToSee };
    try {
      if (rules.ask && !(await confirmAction(rules.ask(now)))) return { end: 'ignored' };
      if (!isOnline()) return await finish(now, step, await settleStep(new NotSentError(STEP_OFFLINE), deps, before), null);
      const pass = rules.isFresh ? await obtainStepUpPass({ fresh: true }) : null;
      if (rules.isFresh && !pass) return { end: 'ignored' };
      const isLast = rules.isLast === true;
      last.current = { id, isLast, stands: deps.stands, settle: (end) => finish(now, step, end, null) };
      if (isThere.current) setShown({ ...NOTHING, busy: id, isGoing: isLast, unknown: shown.unknown?.id === id ? shown.unknown : null });
      const headers = { ...idempotencyHeaders(rules.isRepeatable ? repeatKeys.take(stepKey(now.id, id), before) : stepKey(now.id, id)), ...(pass ? { 'X-Step-Up': pass } : {}) };
      let result: R;
      try {
        result = await send(headers);
      } catch (error) {
        const end = await settleStep(error, deps, before);
        // Also after a refusal: an order ships line by line, so a part of it may have gone.
        readOthersAgain();
        return await finish(now, step, end, null);
      }
      // The button follows the record, so that one is read before the next tap can come.
      if (!rules.isLast) await latest.current.reread().catch(() => null);
      readOthersAgain();
      return await finish(now, step, { end: 'done' }, result);
    } finally {
      isBusy.current = false;
    }
  }

  /** "Check" after a lost answer. */
  async function check(): Promise<void> {
    const asked = last.current;
    if (isBusy.current || !asked) return;
    isBusy.current = true;
    setShown((now) => ({ ...now, busy: asked.id, isGoing: asked.isLast }));
    try {
      const end = await checkStep({ reread: () => latest.current.reread(), stands: asked.stands }, isOnline);
      if (end.end === 'done' || end.end === 'other') readOthersAgain();
      await asked.settle(end);
    } finally {
      isBusy.current = false;
    }
  }

  const { unknown } = shown;
  const isSettled = unknown !== null && record !== undefined && !unknown.isStill(record);
  // Read again by itself, such as once the signal is back, the record says what became of it. That is the answer, as after "Check".
  // When it comes to this step once more, it is another time.
  useEffect(() => {
    // Who is sending or checking settles it.
    if (!isSettled || !unknown || isBusy.current) return;
    repeatKeys.drop(unknown.key);
    const asked = last.current;
    const standing = asked?.id === unknown.id ? asked.stands((record ?? null) as T | null) : 'open';
    if (!asked || standing === 'open') return setShown((now) => (now.unknown === unknown ? { ...now, unknown: null } : now));
    readOthersAgain();
    void asked.settle({ end: standing });
    // Once for each step that is settled.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSettled, unknown]);
  return {
    /** The id of the step that is on its way. */
    busy: shown.busy,
    /** The record is being deleted, so nobody is asked about what they began to write on it. */
    isGoing: shown.isGoing,
    refusal: shown.refusal,
    other: shown.other,
    unknown: unknown && { note: unknown.note, hasTrace: unknown.hasTrace },
    take,
    check,
    /** What the page has found itself, in the place of a refusal: "Name the serial numbers of Phone X first." */
    refuse: (message: string) => show({ refusal: { message, fields: {}, noAnswer: false } }),
    /** Takes the words away. */
    clear: () => {
      if (!isBusy.current) show({});
    },
  };
}

/** What components/kit draws of it. */
export type StepHandle = Pick<ReturnType<typeof useStep>, 'busy' | 'refusal' | 'other' | 'unknown' | 'check' | 'clear'> & { isGoing?: boolean };
