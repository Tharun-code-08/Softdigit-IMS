import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { router, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { confirmAction } from '@/components/ConfirmSheet';
import { showToast } from '@/components/Toast';
import { useFormDraft } from '@/hooks/use-form-draft';
import { askToLeave, useLeaveGuard } from '@/hooks/use-leave-guard';
import { useSaveOnce } from '@/hooks/use-save-once';
import { useScreenOpen } from '@/hooks/use-screen-open';
import { useTyped } from '@/hooks/use-typed';
import { ABOUT_FIELDS, refusalFor, type CompanyRules } from '@/lib/company-fields';
import type { FieldErrors } from '@/lib/errors';
import { draftKey } from '@/lib/form-draft';
import { hasChanges, restoredValues, withTyped, type SameRules } from '@/lib/kit/form-values';
import { DISCARD_DRAFT, heldForm, stageOf, type HeldForm } from '@/lib/kit/kept-form';
import { leaveQuestion } from '@/lib/kit/leave-rules';
import { marksOf } from '@/lib/kit/marks';
import { searchKeys } from '@/lib/query-keys';
import type { SaveEnd } from '@/lib/save-once';
import { useAuthStore } from '@/store/authStore';

export type CreateFormOptions<T extends object, B, R> = {
  /** Names the form, and the record it is about when there is one: 'sales-order-new', 'credit-note:<id of the bill>'. A name stays for good: what is kept on the phones stands under it. */
  form: string;
  /** An empty form, with every one of its fields. Taken when the form opens, and again after a save. */
  start: () => T;
  /** Nothing is worth keeping yet, whatever the form has filled in or the person has chosen on the way, such as the shop. */
  isEmpty?: (values: T) => boolean;
  /** Reads what was kept of the form: as a draft, or with a save that got no answer (`isSent`). Left out: every field that it knows (`restoredValues`). */
  restore?: (kept: unknown, start: T, isSent: boolean) => T;
  /** False for a window: it asks before what is typed is lost, and keeps no draft. */
  keepsDraft?: boolean;
  /** Sends it, with the key that stops it from being saved twice (`idempotencyHeaders`, lib/save-once). */
  send: (request: B, key: string) => Promise<R>;
  /** The form of a save that an older version of the app kept without it. */
  shownFrom?: (request: B) => Partial<T>;
  idOf?: (result: R) => string;
  /** The page of what was saved. Left out for a window: the page below closes it in `onSaved`. */
  route?: (id: string) => Href;
  /** What is being saved, in one or two words: "order". */
  what: string;
  /** "Order SO-0012 saved as a draft". Without an answer that can be shown: the save was found by asking for it. */
  saved: (result: R | null) => string;
  /** Before the page of it opens. `isHere`: the person is still on this form. Lists are read again by themselves only when it was found by asking. */
  onSaved?: (id: string, result: R | null, isHere: boolean) => unknown;
  /** The person throws away what is typed: for what the form holds outside of itself, such as the files that were picked for it. Not in a window, which keeps no draft. */
  onDiscard?: (values: T) => void;
  /** Left out: yes, when something is typed. No where what it is about is going itself. */
  asksToLeave?: boolean;
  /** The form's names for what the server calls something else, such as { items: 'lines', customerId: 'customer' }. */
  names?: Record<string, string>;
  /** The fields that stand on the screen and show what is wrong with them. Left out: all of them. */
  fields?: readonly (keyof T & string)[];
  /** What is shown in each line of a list, by the server's names: { lines: SALE_LINE_MARKS }. */
  lines?: Record<string, readonly string[]>;
  /** The fields that hold several of their own, such as the company's: ['own']. */
  groups?: readonly string[];
  /** What the company asks for (hooks/use-company-fields): a refusal about it is said by the labels of the form. */
  company?: CompanyRules;
  /** For fields whose values can be the same and written differently. Taken once. */
  same?: SameRules<T>;
};

const idIn = (result: unknown) => String((result as { id?: unknown } | null)?.id ?? '');

/**
 * A form that makes something new: what is typed, its draft on the phone, and the save that happens once. It puts an
 * unfinished save back on the screen, empties itself after a save and opens what was made, marks the fields of a refusal and
 * shows the first of them, and asks before something is lost. Shown with components/kit/FormPage or FormSheet:
 *
 *   const form = useCreateForm<OrderForm, OrderBody, SalesOrder>({ form: 'sales-order-new', start: emptyOrder, send, route, what: 'order', … });
 *   <FormPage form={form} foot={<SaveFooter {...form.foot} label="Save order" reason={reason} onSave={() => void form.submit(body)} />}>
 *     <DayField label="Order date" {...form.field('orderDate')} />
 *   </FormPage>
 */
export function useCreateForm<T extends object, B, R>(options: CreateFormOptions<T, B, R>) {
  const { form, what, keepsDraft = true } = options;
  const latest = useRef(options);
  latest.current = options;
  const user = useAuthStore((s) => s.user);
  const queryClient = useQueryClient();
  const screenOpen = useScreenOpen();
  const typed = useTyped<T>(options.start, options.same);
  const { set: typeIn, field, mark, bringBack, restart } = typed;
  /** A draft is on the screen that was there when the form opened. */
  const [isBack, setBack] = useState(false);

  const save = useSaveOnce<HeldForm<B, T>, R>({
    form,
    // The refusal stands over the button.
    quiet: true,
    send: (held, key) => latest.current.send(heldForm<B>(held).request, key),
    onSaved: async (end, isHere) => {
      const { idOf = idIn, route, saved, onSaved } = latest.current;
      const result = end.via === 'send' ? end.result : null;
      const id = end.via === 'send' ? idOf(end.result) : end.id;
      // Found by asking: the lists have not heard of it yet.
      if (end.via === 'check') void queryClient.invalidateQueries();
      else void queryClient.invalidateQueries({ queryKey: searchKeys.all });
      await startOver();
      showToast(saved(result));
      try {
        await onSaved?.(id, result, isHere());
      } catch {
        // It is saved, whatever the page does next.
      }
      if (route && isHere()) {
        letGo();
        router.replace(route(id));
      } else {
        // The form stays there, behind another page or below a window that closes: it takes the next one.
        save.again();
      }
    },
  });
  const stage = stageOf(save.phase);

  /** Worth keeping: it is no draft that the form has filled in something by itself. */
  const isWorthIt = (values: T) => hasChanges(withTyped(typed.record, {}, values, latest.current.same)) && !latest.current.isEmpty?.(values);
  function readBack(kept: unknown, isSent = false): T {
    const { start, restore } = latest.current;
    return restore ? restore(kept, start(), isSent) : restoredValues(start(), kept);
  }

  const drafts = useFormDraft<T>({
    // Not before an unfinished save has been looked for: that one is shown, whatever the draft says.
    key: keepsDraft && save.ready ? draftKey(form, user) : null,
    value: typed.values,
    isEmpty: (kept) => !isWorthIt(readBack(kept)),
    restore: (kept) => {
      if (stage !== 'open') return;
      // What was still empty then does not take away what the form has filled in since.
      bringBack(withTyped(latest.current.start(), {}, readBack(kept), latest.current.same));
      setBack(true);
    },
  });
  const { clear } = drafts;

  // A save that got no answer: the form shows what was sent.
  const held = save.unknown;
  useEffect(() => {
    if (!held) return;
    const { request, shown } = heldForm<B>(held.body);
    const { start, shownFrom } = latest.current;
    bringBack(shown ? readBack(shown, true) : restoredValues(start(), shownFrom?.(request)));
    setBack(false);
    // Once for each held save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [held?.firstSentAt]);

  const { company } = options;
  const refusal = useMemo(() => (save.refusal && company ? refusalFor(save.refusal, company) : save.refusal), [save.refusal, company]);
  const isAboutFields = ABOUT_FIELDS.has(save.refusal?.code);
  // The settings have changed since this phone read them: a field that was added a minute ago appears, and is marked.
  useEffect(() => {
    if (isAboutFields) void queryClient.invalidateQueries({ queryKey: ['mobile-config'] });
  }, [isAboutFields, queryClient]);
  const rules = { names: options.names, fields: options.fields ?? Object.keys(typed.record), lines: options.lines, groups: options.groups };
  useEffect(() => {
    if (!refusal) return;
    const { names, fields, lines, groups, start } = latest.current;
    mark(marksOf(refusal.fields, { names, fields: fields ?? Object.keys(start()), lines, groups }).marks);
  }, [refusal, mark]);

  /** Throws away what is typed, with the draft of it. */
  async function startOver(): Promise<void> {
    await clear();
    restart(latest.current.start());
    setBack(false);
  }

  const discard = async (andThen: () => Promise<void>): Promise<void> => {
    latest.current.onDiscard?.(typed.values);
    await andThen();
  };

  const isTyped = typed.isChanged && isWorthIt(typed.values);
  const question = options.asksToLeave === false ? 'none' : leaveQuestion({ isTyped, stage, keepsDraft, keepsSent: true });
  const leave = () => askToLeave(question, () => discard(clear));
  const letGo = useLeaveGuard(question, leave);

  /** When the person has gone on meanwhile, nobody sees the words over the button. */
  async function told(end: Promise<SaveEnd<R>>): Promise<SaveEnd<R>> {
    const result = await end;
    if (result.end === 'refused' && !screenOpen()) showToast(result.refusal.message, 'error', 4000);
    return result;
  }

  const { clearRefusal } = save;
  const set = useCallback((more: Parameters<typeof typeIn>[0]) => {
    clearRefusal();
    typeIn(more);
  }, [clearRefusal, typeIn]);

  const locked = save.locked;
  return {
    values: typed.values,
    /** Something worth keeping is typed. */
    isTyped,
    /** What the person types or chooses. */
    set,
    /** What the form fills in by itself, such as the customer of the page before: it is not taken for typed, and what is typed stays. */
    fill: typed.fill,
    /** The same where nothing else is possible, such as the only shop there is: it also takes the place of what is typed. */
    fillOver: typed.fillOver,
    /** For one field of components/kit/Fields. */
    field: <K extends keyof T & string>(name: K) => ({ ...field(name), onChange: (value: T[K]) => set({ [name]: value } as unknown as Partial<T>), disabled: locked }),
    /** For the `errors` of a line editor. */
    lineErrors: typed.lineErrors,
    /** For the `errors` of a group of fields, such as components/CompanyFields. */
    groupErrors: typed.groupErrors,
    /** An unfinished save and a draft have been looked for. */
    isReady: save.ready && drafts.ready,
    /** Ready, and nothing in it yet: the moment to `fill` in what a link has brought along. */
    isFresh: save.ready && drafts.ready && stage === 'open' && !isBack && !typed.isChanged,
    /** It cannot be changed now: it is being sent, or not known yet. */
    locked,
    sending: save.phase === 'sending',
    looks: typed.looks,
    /** A draft was brought back. `discard` asks first. */
    broughtBack: isBack && drafts.savedAt !== null
      ? { savedAt: drafts.savedAt, discard: () => void confirmAction(DISCARD_DRAFT).then((isSure) => (isSure ? discard(startOver) : undefined)) }
      : null,
    /**
     * Sends it once. `wrong`: what the form has found itself, by its own names of the fields: they are marked, and nothing is
     * sent. Answers how it ended; 'ignored' when nothing was done.
     */
    submit: async (request: B, wrong: FieldErrors = {}): Promise<SaveEnd<R>> => {
      if (Object.keys(wrong).length > 0) {
        mark(wrong);
        return { end: 'ignored' };
      }
      return told(save.submit({ request, shown: typed.values }));
    },
    /** Marks these fields and shows the first one. */
    mark,
    startOver,
    /** For the back button of a window: asks first when something would be lost. */
    close: async (onClose: () => void): Promise<void> => {
      if (stage === 'sending' || !(await leave())) return;
      onClose();
    },
    save,
    /** For components/SaveFooter, with its `label`, `onSave` and `reason`. */
    foot: {
      save: { ...save, refusal, ready: save.ready && drafts.ready, resend: () => told(save.resend()) },
      what,
      route: options.route,
      marked: refusal ? marksOf(refusal.fields, rules).marked : [],
      onStartOver: () => discard(startOver),
      onLook: Object.keys(typed.marks).length > 0 ? typed.look : undefined,
    },
  };
}
