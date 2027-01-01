import { useState } from 'react';
import { usePreventRemove } from 'expo-router';
import { confirmAction } from '@/components/ConfirmSheet';
import { NOT_REFUSED, useHrWindow, type HrSubmitOptions, type HrWork } from '@/hooks/use-hr-window';
import { useScreenOpen } from '@/hooks/use-screen-open';
import { hasChanges, onNewerRecord, valuesOf, withTyped } from '@/lib/hr/form-values';
import { noAnswerText, saveProblem } from '@/lib/hr/save-problem';
import { useAuthStore } from '@/store/authStore';

/** `mayBeSaved`: the last press got no answer, so nobody can say that it is not saved. */
const askToDiscard = (mayBeSaved: boolean) =>
  confirmAction(mayBeSaved
    ? { title: 'Leave without an answer?', message: 'No answer came back the last time, so it may be saved already. Look whether it is there before you enter it again.', confirmLabel: 'Leave', cancelLabel: 'Keep editing' }
    : { title: 'Discard unsaved changes?', message: 'What you typed here is not saved.', confirmLabel: 'Discard changes', cancelLabel: 'Keep editing', tone: 'danger' });
const askToRepeat = () =>
  confirmAction({ title: 'Save it again?', message: 'No answer came back the last time, so it may be there already. Look in the list first, or it can be there twice.', confirmLabel: 'Save again', cancelLabel: 'Go back' });

export type HrFormOptions<T extends object> = {
  /** The values of the record that was opened, with its version when it has one, or of an empty form. Taken once. */
  start: T;
  /**
   * The server takes the same thing only once: it gets a key (lib/request-key) or the version of the record. Otherwise the
   * person is asked before it is sent again after a lost answer.
   */
  isTakenOnce: boolean;
  /** The record as it is now, for "Reload" after somebody else has changed it. Read from the server, not from what is kept. */
  read?: () => Promise<T>;
  /** The fields that stand on the screen, where a refusal can be marked. Left out: every one of `start`. */
  fields?: readonly string[];
  /** The own names of fields that the server calls something else, such as { managerId: 'reportsToId' }. */
  names?: Record<string, string>;
};

/**
 * One form of HR, on a page or in a window: what is typed, what the server says against it, and the question before unsaved
 * changes are lost. Everything typed is in the memory only and never written to the phone, so neither hooks/use-form-draft
 * nor hooks/use-save-once is used in HR. Shown with components/hr/HrForm.
 */
export function useHrForm<T extends object>({ start, isTakenOnce, read, fields = Object.keys(start), names }: HrFormOptions<T>) {
  const [record, setRecord] = useState(start);
  const [typed, setTyped] = useState<Partial<T>>({});
  const [isDone, setDone] = useState(false);
  const [reading, setReading] = useState(false);
  const [readProblem, setReadProblem] = useState('');
  const { problem, unknown, changed, sending, submit, setRefused } = useHrWindow(fields, { names, noAnswer: noAnswerText(isTakenOnce) });
  const screenOpen = useScreenOpen();
  const values = valuesOf(record, typed);
  const isChanged = !isDone && hasChanges(typed);

  // A sign-out takes the page away without a question.
  const isSignedIn = useAuthStore((s) => s.accessToken !== null);
  const letGo = usePreventRemove(isSignedIn && (isChanged || sending), ({ repeat }) => {
    if (sending) return;
    void askToDiscard(unknown).then((isSure) => {
      if (!isSure) return;
      setDone(true);
      repeat();
    });
  });

  /** What was typed in a field takes its mark away. */
  function set(more: Partial<T>): void {
    setDone(false);
    setTyped((now) => withTyped(record, now, more));
    setRefused((now) => ({ ...now, problem: { ...now.problem, fields: Object.fromEntries(Object.entries(now.problem.fields).filter(([name]) => !(name in more))) } }));
  }

  /** Goes on with another record: that of now, or the one that was saved. What is typed stays over it. */
  function startFrom(newer: T): void {
    setRecord(newer);
    setTyped((now) => onNewerRecord(newer, now));
    setRefused(NOT_REFUSED);
    setReadProblem('');
  }

  async function reload(): Promise<void> {
    if (!read || reading) return;
    setReading(true);
    setReadProblem('');
    try {
      startFrom(await read());
    } catch (error) {
      setReadProblem(saveProblem(error, [], false).window);
    } finally {
      setReading(false);
    }
  }

  return {
    values,
    /** Only what was changed, for a request that sends no more than that. */
    typed,
    isChanged,
    set,
    /** For one field of components/hr/HrFields: `<HrDateField label="Joining day" {...form.field('joiningDate')} />`. */
    field: <K extends keyof T & string>(name: K) => ({
      value: values[name],
      onChange: (value: T[K]) => set({ [name]: value } as unknown as Partial<T>),
      error: problem.fields[name] as string | undefined,
    }),
    problem,
    changed,
    /** An answer got lost before, so what is there now can be the own change. */
    unknown,
    sending,
    reading,
    readProblem,
    reload: read ? reload : null,
    startFrom,
    /**
     * Sends it once, when nothing is `missing`. Answers whether it went through; what was typed stays when it did not. Then
     * the page calls `leave`, and a window closes.
     */
    submit: async (missing: Record<string, string>, work: HrWork, options: HrSubmitOptions = {}): Promise<boolean> => {
      const isRepeated = unknown && !isTakenOnce && options.changes !== false && Object.keys(missing).length === 0;
      if (isRepeated && !(await askToRepeat())) return false;
      return submit(missing, work, options);
    },
    /** Leaves the page after a save without the question. Not when the person has gone somewhere else meanwhile. */
    leave: (go: () => void): void => {
      setDone(true);
      letGo();
      if (screenOpen()) go();
    },
    /** For the back button of a window and its "Go back": asks first when something would be lost. */
    close: async (onClose: () => void): Promise<void> => {
      if (sending || (isChanged && !(await askToDiscard(unknown)))) return;
      setDone(true);
      onClose();
    },
  };
}
