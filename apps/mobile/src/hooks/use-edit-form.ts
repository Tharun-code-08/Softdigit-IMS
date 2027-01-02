import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { router, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { confirmAction } from '@/components/ConfirmSheet';
import { showToast } from '@/components/Toast';
import { useFormDraft } from '@/hooks/use-form-draft';
import { askToLeave, useLeaveGuard } from '@/hooks/use-leave-guard';
import { useScreenOpen } from '@/hooks/use-screen-open';
import { useTyped } from '@/hooks/use-typed';
import { ABOUT_FIELDS, refusalFor, type CompanyRules } from '@/lib/company-fields';
import { describeError, type FieldErrors, type Refusal } from '@/lib/errors';
import { draftKey } from '@/lib/form-draft';
import { haptics } from '@/lib/haptics';
import { bothChangedText, checkEdit, draftOver, meanwhileText, saveEdit, type EditChange, type EditDeps, type EditEnd, type KeptEdit, type Opened } from '@/lib/kit/edit-rules';
import { clashesOf, type JoinRules, type SameRules } from '@/lib/kit/form-values';
import { DISCARD_DRAFT } from '@/lib/kit/kept-form';
import { leaveQuestion, type SaveStage } from '@/lib/kit/leave-rules';
import { atTheirPlaces, marksOf } from '@/lib/kit/marks';
import { isOnline } from '@/lib/network';
import { searchKeys } from '@/lib/query-keys';
import { NOT_SENT_OFFLINE } from '@/lib/save-once';
import { useAuthStore } from '@/store/authStore';

export type EditFormOptions<T extends object> = {
  /** Names the form and the record: 'sales-order-edit:<id>'. What is typed is kept on the phone under it. */
  form: string;
  /**
   * The record as it was read, with every field of the form. So the form is drawn once the record is there. When a newer one
   * comes while nothing is typed, the form goes on with that.
   */
  opened: Opened<T>;
  /** Reads it anew from the server, such as `queryClient.fetchQuery` with `staleTime: 0`, so that the page sees it too. */
  read: () => Promise<Opened<T>>;
  /** Sends what was changed, with `unmodifiedSince(opened.version)` where the server compares versions. */
  send: (change: EditChange<T>) => Promise<unknown>;
  /** For a server that does not: the record is read first, and the person is asked when somebody else has changed the same fields. */
  askFirst?: EditDeps<T>['askFirst'];
  /** False for a window: it asks before what is typed is lost, and keeps no draft. */
  keepsDraft?: boolean;
  /** What is being changed, in one or two words: "order". */
  what: string;
  /** "Order changed". */
  saved: string;
  /** Before the form closes. What is read again belongs here. `isHere`: the person is still on this form. */
  onSaved?: (isHere: boolean) => unknown;
  /** The page of the record, for when the form was not opened from there. Left out for a window: it closes in `onSaved`. */
  route?: Href;
  /** The words for the fields, for what two people have changed. */
  labels?: Record<string, string>;
  /** As in hooks/use-create-form. */
  names?: Record<string, string>;
  fields?: readonly (keyof T & string)[];
  lines?: Record<string, readonly string[]>;
  groups?: readonly string[];
  /** Where line N of the request stands in the form. Left out: at the same place. */
  placeOf?: (values: T, index: number) => number;
  company?: CompanyRules;
  /** For fields whose values can be the same and written differently. It also counts while somebody types, so "50." is not the same as "50". Taken once. */
  same?: SameRules<T>;
  /**
   * The same for what was sent against the record as it is read again, where that is written otherwise: lines, which get new ids at
   * each save, and prices that the server has rounded. Left out: `same`.
   */
  stands?: SameRules<T>;
  /** For a field that holds several values, such as the company's own fields: `{ own: joinedAnswers }`. What somebody else has changed beside the person stays. Taken once. */
  joins?: JoinRules<T>;
};

type State<T> = {
  stage: SaveStage | 'checking';
  refusal: Refusal | null;
  note: string | null;
  /** What was sent last. "Save again" sends exactly that. */
  sent: EditChange<T> | null;
};
/** Somebody else has changed the record. `over`: what was typed over. `isRead`: the newest record is below what is typed. */
type Meanwhile<T> = { over: Opened<T>; isDraft: boolean; isRead: boolean };

/**
 * A form that changes a record: only what differs is sent and kept as a draft, so it lies over the newest record. It looks up
 * what became of a lost answer, and lets the person say what becomes of their changes when somebody else was faster. Shown with
 * components/kit/FormPage and EditFooter:
 *
 *   const form = useEditForm<OrderForm>({ form: `sales-order-edit:${order.id}`, opened: { version: order.updatedAt, values: orderForm(order) }, … });
 *   <FormPage form={form} foot={<EditFooter {...form.foot} label="Save changes" onSave={() => void form.submit()} />}>
 *     <DayField label="Order date" {...form.field('orderDate')} />
 *   </FormPage>
 *
 * A page whose record cannot be changed any more says why in place of the form, and calls `useDropDraft` (hooks/use-form-draft).
 */
export function useEditForm<T extends object>(options: EditFormOptions<T>) {
  const { form, what, keepsDraft = true } = options;
  const latest = useRef(options);
  latest.current = options;
  const user = useAuthStore((s) => s.user);
  const screenOpen = useScreenOpen();
  const queryClient = useQueryClient();
  /** The record that what is typed lies over. */
  const [opened, setOpened] = useState(options.opened);
  const compared = () => latest.current.stands ?? latest.current.same;
  const typed = useTyped<T>(() => options.opened.values, options.same, options.joins);
  const { set: typeIn, field, mark, bringBack, goOn, restart } = typed;
  const [{ stage, refusal: refused, note, sent }, setState] = useState<State<T>>({ stage: 'open', refusal: null, note: null, sent: null });
  const { company } = options;
  const refusal = useMemo(() => (refused && company ? refusalFor(refused, company) : refused), [refused, company]);
  const [meanwhile, setMeanwhile] = useState<Meanwhile<T> | null>(null);
  const [isBack, setBack] = useState(false);
  // A second quick tap comes before the stage is drawn.
  const isBusy = useRef(false);

  // It was read anew, such as when the page opened with what the phone had of it.
  const newer = options.opened;
  useEffect(() => {
    if (newer.version === opened.version || stage !== 'open' || meanwhile || typed.isChanged) return;
    setOpened(newer);
    goOn(newer.values);
    // Once for each version that comes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newer.version]);

  // While the person has not said what becomes of their changes, the draft stays one over the older record: it asks again then.
  const over = meanwhile?.over ?? opened;
  const drafts = useFormDraft<KeptEdit<T>>({
    key: keepsDraft ? draftKey(form, user) : null,
    value: { version: over.version, began: over.values, typed: typed.typed },
    isEmpty: (kept) => draftOver(kept, opened, compared(), options.joins) === null,
    restore: (kept) => {
      const found = draftOver(kept, opened, compared(), options.joins);
      if (!found) return;
      bringBack(found.typed);
      if (found.since) setMeanwhile({ over: found.since, isDraft: true, isRead: true });
      setBack(true);
    },
  });
  const { clear } = drafts;

  /** The record as it is now, with nothing typed. */
  async function startAnew(): Promise<void> {
    await clear();
    restart(opened.values);
    setMeanwhile(null);
    setBack(false);
    setState({ stage: 'open', refusal: null, note: null, sent: null });
  }

  const question = leaveQuestion({ isTyped: typed.isChanged, stage: stage === 'checking' ? 'unknown' : stage, keepsDraft, keepsSent: keepsDraft });
  const leave = () => askToLeave(question, clear);
  const letGo = useLeaveGuard(question, leave);

  function refuse(said: Refusal): void {
    const { names, fields, lines, groups, placeOf, company: rulesNow } = latest.current;
    const why = placeOf ? { ...said, fields: atTheirPlaces(said.fields, (index) => placeOf(typed.values, index)) } : said;
    setState({ stage: 'open', refusal: why, note: null, sent: null });
    // The settings have changed since this phone read them: a field that was added a minute ago appears, and is marked.
    if (ABOUT_FIELDS.has(why.code)) void queryClient.invalidateQueries({ queryKey: ['mobile-config'] });
    mark(marksOf((rulesNow ? refusalFor(why, rulesNow) : why).fields, { names, fields: fields ?? Object.keys(opened.values), lines, groups }).marks);
    // When the person has gone on meanwhile, nobody sees the words over the button.
    if (!screenOpen()) showToast(why.message, 'error', 4000);
  }

  /** The newest record below what is typed. */
  function goOnOver(now: Opened<T>): void {
    setOpened(now);
    goOn(now.values);
  }

  async function settle(end: EditEnd<T>, change: EditChange<T>): Promise<boolean> {
    if (end.end === 'saved' || end.end === 'part') void queryClient.invalidateQueries({ queryKey: searchKeys.all });
    if (end.end === 'saved') {
      setState({ stage: 'saved', refusal: null, note: null, sent: null });
      await clear();
      setBack(false);
      showToast(latest.current.saved);
      try {
        await latest.current.onSaved?.(screenOpen());
      } catch {
        // It is saved, whatever the page does next.
      }
      const { route } = latest.current;
      if (route !== undefined && screenOpen()) {
        letGo();
        if (router.canGoBack()) router.back();
        else router.replace(route);
      }
      return true;
    }
    if (end.end === 'unknown') {
      haptics.warning();
      setState({ stage: 'unknown', refusal: null, note: end.note, sent: change });
    } else if (end.end === 'changed') {
      setState({ stage: 'open', refusal: null, note: null, sent: null });
      if (end.now) goOnOver(end.now);
      setMeanwhile({ over: change.opened, isDraft: false, isRead: end.now !== null });
    } else if (end.end === 'part') {
      // What is saved is in the newest record, so only the rest still counts as typed.
      if (end.now) goOnOver(end.now);
      refuse({ message: end.message, fields: {}, noAnswer: false });
    } else if (end.end === 'refused') refuse(end.refusal);
    else setState({ stage: 'open', refusal: null, note: null, sent: null });
    return false;
  }

  const deps = (): EditDeps<T> => {
    const { send, read, askFirst, joins } = latest.current;
    return { send, read, askFirst, same: compared(), joins, isOnline, offline: keepsDraft ? 'You’re offline. Your changes are kept on this phone.' : NOT_SENT_OFFLINE };
  };

  async function run(change: EditChange<T>, now: 'sending' | 'checking', work: () => Promise<EditEnd<T>>): Promise<boolean> {
    if (isBusy.current) return false;
    isBusy.current = true;
    setState({ stage: now, refusal: null, note: null, sent: change });
    try {
      return await settle(await work(), change);
    } catch (error) {
      refuse(describeError(error));
      return false;
    } finally {
      isBusy.current = false;
    }
  }

  /** Reads the record once more, when that was not possible right after somebody else had changed it. */
  async function reload(): Promise<void> {
    if (isBusy.current) return;
    isBusy.current = true;
    setState({ stage: 'checking', refusal: null, note: null, sent: null });
    try {
      goOnOver(await latest.current.read());
      setMeanwhile((before) => before && { ...before, isRead: true });
      setState({ stage: 'open', refusal: null, note: null, sent: null });
    } catch (error) {
      setState({ stage: 'open', refusal: describeError(error), note: null, sent: null });
    } finally {
      isBusy.current = false;
    }
  }

  const set = useCallback((more: Parameters<typeof typeIn>[0]) => {
    setState((now) => (now.refusal ? { ...now, refusal: null } : now));
    typeIn(more);
  }, [typeIn]);

  const locked = stage !== 'open' || meanwhile !== null;
  const rules = { names: options.names, fields: options.fields ?? Object.keys(opened.values), lines: options.lines, groups: options.groups };
  const clashes = meanwhile?.isRead ? clashesOf(meanwhile.over.values, opened.values, typed.typed, compared(), options.joins) : [];
  return {
    values: typed.values,
    /** Only what was changed. */
    typed: typed.typed,
    /** The record it lies over. */
    opened,
    isChanged: typed.isChanged,
    /** It cannot be changed now: it is being sent, or the person has something to decide first. */
    locked,
    /** What the person types or chooses. */
    set,
    /** What the form fills in by itself: it is not taken for a change. */
    fill: typed.fill,
    /** For one field of components/kit/Fields. */
    field: <K extends keyof T & string>(name: K) => ({ ...field(name), onChange: (value: T[K]) => set({ [name]: value } as unknown as Partial<T>), disabled: locked }),
    /** For the `errors` of a line editor. */
    lineErrors: typed.lineErrors,
    /** For the `errors` of a group of fields, such as components/CompanyFields. */
    groupErrors: typed.groupErrors,
    isReady: drafts.ready,
    sending: stage === 'sending',
    looks: typed.looks,
    /** A draft was brought back. `discard` asks first. */
    broughtBack: isBack && drafts.savedAt !== null
      ? { savedAt: drafts.savedAt, discard: () => void confirmAction(DISCARD_DRAFT).then((isSure) => (isSure ? startAnew() : undefined)) }
      : null,
    /** Saves what was changed. `wrong`: what the form has found itself: it is marked, and nothing is sent. Answers whether it is saved. */
    submit: async (wrong: FieldErrors = {}): Promise<boolean> => {
      if (Object.keys(wrong).length > 0) {
        mark(wrong);
        return false;
      }
      if (locked || !typed.isChanged) return false;
      const change = { typed: typed.typed, values: typed.values, opened };
      return run(change, 'sending', () => saveEdit(change, deps()));
    },
    /** Marks these fields and shows the first one. */
    mark,
    startAnew,
    /** For the back button of a window: asks first when something would be lost. */
    close: async (onClose: () => void): Promise<void> => {
      if (stage === 'sending' || !(await leave())) return;
      onClose();
    },
    /** For components/kit/EditFooter, with its `label`, `onSave` and `reason`. */
    foot: {
      stage,
      refusal,
      note,
      what,
      isReady: drafts.ready && typed.isChanged,
      marked: refusal ? marksOf(refusal.fields, rules).marked : [],
      onLook: Object.keys(typed.marks).length > 0 ? typed.look : undefined,
      onSaveAgain: () => sent && void run(sent, 'sending', () => saveEdit(sent, deps(), true)),
      onCheck: () => sent && void run(sent, 'checking', () => checkEdit(sent, deps())),
      /** Somebody else was faster: the question, and its two answers. `isRead` false: the newest record could not be read yet. */
      meanwhile: meanwhile && {
        text: meanwhile.isRead ? `${meanwhileText(what, meanwhile.isDraft)}${bothChangedText(clashes, options.labels ?? {})}` : `Somebody changed this ${what} while you were typing. Load it again to see it: what you typed stays.`,
        isRead: meanwhile.isRead,
        onKeep: () => setMeanwhile(null),
        onStartAnew: () => void startAnew(),
        onReload: () => void reload(),
      },
    },
  };
}
