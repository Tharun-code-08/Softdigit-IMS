import { useCallback, useEffect, useRef, useState } from 'react';
import { router, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { chooseAction, confirmAction } from '@/components/ConfirmSheet';
import { showToast } from '@/components/Toast';
import { useFormDraft } from '@/hooks/use-form-draft';
import { askToLeave, useLeaveGuard } from '@/hooks/use-leave-guard';
import { useScreenOpen } from '@/hooks/use-screen-open';
import { useTyped } from '@/hooks/use-typed';
import { ABOUT_FIELDS, refusalFor, type CompanyRules, type OwnAnswers } from '@/lib/company-fields';
import { describeError, type FieldErrors, type Refusal } from '@/lib/errors';
import { draftKey } from '@/lib/form-draft';
import { hasChanges, withTyped, type SameRules } from '@/lib/kit/form-values';
import { DISCARD_DRAFT } from '@/lib/kit/kept-form';
import { leaveQuestion } from '@/lib/kit/leave-rules';
import { atTheirPlaces, marksOf, type MarkRules } from '@/lib/kit/marks';
import type { OfflineOperation, QueuePath } from '@/lib/offline-queue';
import { savedWords, type SaveMode } from '@/lib/queued-form';
import { newSaveKey } from '@/lib/save-key';
import { usableKey } from '@/lib/save-once';
import { NOT_SENT_PAGE } from '@/lib/waiting-rules';
import { AlreadyQueuedError, createWarehouseIntent, DocumentRefusedError, queuedDocument, QueuedOfflineError } from '@/lib/warehouse-queue';
import { useAuthStore } from '@/store/authStore';

/** What a receipt and an issue have in common. */
type Values = { shopId: string; own: OwnAnswers };

export type QueueFormOptions<T extends Values> = {
  /** Where it is saved, and where its page stands. */
  path: QueuePath;
  /** The name of its draft, which stays for good: 'goods-receipt', 'goods-receipt:order:<id>'. Null while it is not known yet what the form is about. */
  draft: string | null;
  /** The refused document that is corrected here, by its id in the queue (from the page "Not sent yet"). */
  queued?: string;
  /** An empty form, with every one of its fields. */
  start: () => T;
  /** Nothing is worth keeping yet. */
  isEmpty: (values: T) => boolean;
  /** Reads what was kept of the form, also by an earlier build. */
  restore: (kept: unknown, start: T) => T;
  /** The form of a queued document that was kept without it. */
  fromRequest: (payload: Record<string, unknown>) => T;
  /** What was read about the values since, such as the unit of a product. It is shown, sent and kept, and never counts as typed. `ownRows`: as in the answer of this hook. */
  complete?: (values: T, ownRows: readonly string[]) => T;
  /** For fields whose values can be the same and written differently, such as lines. Taken once. */
  same?: SameRules<T>;
  /** A half-typed correction is about something else than the page: it waits until the page has followed. */
  waits?: (values: T) => boolean;
  company: CompanyRules;
  /** What can be marked, as in hooks/use-create-form. The company's own fields stand in `own`. */
  marks: Omit<MarkRules, 'groups'>;
  /** Where line N of the request stands in the form. Left out: at the same place. */
  placeOf?: (values: T, index: number) => number;
  words: {
    /** "Goods receipt", for a document without a number. */
    kind: string;
    /** "GR-7 saved and posted. Stock updated." */
    posted: (name: string) => string;
    /** The reason why it was not posted, with what to do about it. */
    explain?: (reason: string) => string;
  };
  /** Lists and figures that change with it. */
  onSaved?: () => unknown;
  /** The draft was thrown away and the form is empty again. */
  onStartOver?: () => unknown;
};

type Said = { refusal: Refusal; marked: readonly string[] } | null;

/**
 * The form of a document that goes out through the queue of the phone (lib/warehouse-queue): it can be saved without a signal, as a
 * draft or posted at once, and a refused one is opened again to be corrected. What is typed is kept as a draft with the key of the
 * save, so that a document the queue holds already is never queued twice. Shown with FormPage and components/QueueFoot.
 */
export function useQueueForm<T extends Values>(options: QueueFormOptions<T>) {
  const { path, queued, draft: draftName } = options;
  const latest = useRef(options);
  latest.current = options;
  const user = useAuthStore((s) => s.user);
  const queryClient = useQueryClient();
  const screenOpen = useScreenOpen();
  const typed = useTyped<T>(options.start, options.same);
  const { set: typeIn, mark, bringBack, restart } = typed;

  /** One for each document, and the same one when it is saved again. */
  const [key, setKey] = useState(newSaveKey);
  const [replaces, setReplaces] = useState(queued);
  const ownRows = replaces ? [key, replaces] : [key];
  const values = options.complete ? options.complete(typed.values, ownRows) : typed.values;
  const [said, setSaid] = useState<Said>(null);
  const [saving, setSaving] = useState<SaveMode | null>(null);
  // The state is drawn too late for a second quick tap.
  const isSaving = useRef(false);

  const readBack = (kept: unknown): T => latest.current.restore(kept, latest.current.start());
  const isWorthIt = (now: T) => hasChanges(withTyped(typed.record, {}, now, latest.current.same)) && !latest.current.isEmpty(now);
  const drafts = useFormDraft<T & { idempotencyKey?: string }>({
    key: draftName ? draftKey(draftName, user) : null,
    value: { ...values, idempotencyKey: key },
    isEmpty: (kept) => !isWorthIt(readBack(kept)),
    restore: (kept) => {
      const { start, same } = latest.current;
      restart(start());
      bringBack(withTyped(start(), {}, readBack(kept), same));
      if (usableKey(kept.idempotencyKey)) setKey(kept.idempotencyKey);
    },
  });
  const { clear, restored: isBack } = drafts;

  // The refused document: undefined while it is looked for, null when it is not there any more.
  const [stuck, setStuck] = useState<OfflineOperation | null | undefined>(undefined);
  const [isSeeded, setSeeded] = useState(false);
  useEffect(() => {
    if (!queued) return;
    let isThere = true;
    void queuedDocument(queued).catch(() => null).then((row) => (isThere ? setStuck(row) : undefined));
    return () => {
      isThere = false;
    };
  }, [queued]);

  /** `of`: the form that was sent, when it is the one on the screen. */
  function showRefusal(refusal: Refusal, of: T | null): void {
    const { company, marks: rules, placeOf } = latest.current;
    const { fields, ...rest } = refusalFor(refusal, company);
    const placed = of && placeOf ? atTheirPlaces(fields, (index) => placeOf(of, index)) : fields;
    const found = of ? marksOf(placed, { ...rules, groups: ['own'] }) : { marks: {}, marked: [] };
    setSaid({ refusal: { ...rest, fields: placed }, marked: found.marked });
    mark(found.marks);
    // The settings have changed since this phone read them: a field that was added a minute ago appears.
    if (ABOUT_FIELDS.has(refusal.code)) void queryClient.invalidateQueries({ queryKey: ['mobile-config'] });
  }

  const isWaiting = isBack && (options.waits?.(typed.values) ?? false);
  useEffect(() => {
    // Once it is finished there is nothing to correct, and what was sent is not kept.
    if (!queued || stuck?.state !== 'conflict' || !drafts.ready || isSeeded || isWaiting) return;
    const { start, restore, fromRequest } = latest.current;
    const kept = restore(stuck.form ?? fromRequest(stuck.payload), start());
    if (!isBack) restart(kept);
    // In a correction that is half typed already, the lines can stand elsewhere by now.
    if (stuck.refusal) showRefusal({ ...stuck.refusal, noAnswer: false }, isBack ? null : kept);
    setSeeded(true);
    // `showRefusal` only hands on what is given to it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queued, stuck, drafts.ready, isBack, isSeeded, isWaiting, restart]);

  const isGone = queued !== undefined && stuck !== undefined && stuck?.state !== 'conflict';
  const isReady = drafts.ready && (!queued || isSeeded) && !isGone;

  /** Empties the form. `keepsShop`: the next one is made in the same shop, as after a save. */
  async function startOver({ keepsShop }: { keepsShop: boolean }): Promise<void> {
    await clear();
    const { shopId } = typed.values;
    restart({ ...latest.current.start(), ...(keepsShop && shopId ? { shopId } : {}) });
    setKey(newSaveKey());
    setSaid(null);
  }

  const isTyped = draftName !== null && typed.isChanged && isWorthIt(values);
  // What was sent stands in the queue, so nobody is held while it is on its way.
  const question = leaveQuestion({ isTyped, stage: saving ? 'sending' : 'open', keepsDraft: true, keepsSent: true });
  const letGo = useLeaveGuard(question, () => askToLeave(question, clear));
  /** Nobody who has gone on meanwhile is moved. */
  function goTo(page: string): void {
    if (!screenOpen()) return;
    letGo();
    router.replace(page as Href);
  }

  /** What a save that did not go through means for the form, which keeps what is typed. */
  function keepForm(error: unknown, sent: T): void {
    if (error instanceof DocumentRefusedError) {
      setKey(newSaveKey());
      const { keptRowId } = error;
      if (keptRowId) {
        // The correction waits on the phone in place of the one before. The page goes on with that one, so that a draft is found from there.
        setReplaces(keptRowId);
        if (screenOpen()) router.setParams({ queued: keptRowId });
      }
    }
    const refusal = describeError(error);
    showRefusal(refusal, sent);
    // When the person has gone on meanwhile, nobody sees the words over the buttons.
    if (!screenOpen()) showToast(refusal.message, 'error', 4000);
  }

  /** The phone holds this key with other contents: only the person can say that this is another document. */
  async function askAboutBoth(message: string): Promise<void> {
    const chosen = await chooseAction({
      title: 'Already on this phone',
      message,
      icon: 'phone-portrait-outline',
      choices: [{ value: 'look', label: 'See what is not sent yet' }, { value: 'both', label: 'Save this one too' }, { value: 'stay', label: 'Stay here' }],
    });
    if (chosen === 'both') setKey(newSaveKey());
    if (chosen === 'look') router.push(NOT_SENT_PAGE as Href);
  }

  /** `wrong`: what the form has found itself, by its own names of the fields: they are marked, and nothing is sent. */
  async function save(mode: SaveMode, request: object, wrong: FieldErrors): Promise<void> {
    if (isSaving.current || !isReady) return;
    setSaid(null);
    if (Object.keys(wrong).length > 0) return mark(wrong);
    isSaving.current = true;
    setSaving(mode);
    try {
      const saved = await createWarehouseIntent(path, request as Record<string, unknown>, key, { post: mode === 'post', form: values, replaces });
      await startOver({ keepsShop: true });
      const { words, onSaved } = latest.current;
      void onSaved?.();
      const { said: text, problem } = savedWords(saved, mode, { ...words, name: saved.documentNumber ?? words.kind });
      goTo(`${path}/${saved.documentId}`);
      if (problem) void chooseAction({ title: 'Saved as a draft', message: problem, icon: 'document-text-outline', choices: [{ value: 'ok', label: 'OK' }] });
      else showToast(text);
    } catch (error) {
      if (error instanceof QueuedOfflineError) {
        // It stands in the queue: the form is done, and the document is not lost.
        await startOver({ keepsShop: true });
        goTo(NOT_SENT_PAGE);
        showToast(error.message, 'info', 4500);
      } else if (error instanceof AlreadyQueuedError) void askAboutBoth(error.message);
      else keepForm(error, values);
    } finally {
      isSaving.current = false;
      setSaving(null);
    }
  }

  const set = useCallback((more: Parameters<typeof typeIn>[0]) => {
    setSaid(null);
    typeIn(more);
  }, [typeIn]);
  const locked = saving !== null;
  const { savedAt } = drafts;
  return {
    values,
    /** What the person types or chooses. */
    set,
    /** What the form fills in by itself: it is not taken for typed, and what is typed stays. */
    fill: typed.fill,
    /** The same where nothing else is possible, such as the shop of an order: it also takes the place of what is typed. */
    fillOver: typed.fillOver,
    /** For one field of components/kit/Fields. */
    field: <K extends keyof T & string>(name: K) => ({ ...typed.field(name), onChange: (value: T[K]) => set({ [name]: value } as unknown as Partial<T>), disabled: locked }),
    lineErrors: typed.lineErrors,
    groupErrors: typed.groupErrors,
    /** A draft, and the document that is corrected, have been looked for. */
    isReady,
    /** What is on the screen is from before, and not filled in by now. */
    isBack,
    /** A half-typed correction is about something else than the page (`waits`): the page has to follow it. */
    isWaiting: queued !== undefined && !isSeeded && isWaiting,
    /** Ready, and nothing in it yet: the moment to `fill` in what fits. */
    isFresh: isReady && !queued && !isBack && !typed.isChanged,
    locked,
    looks: typed.looks,
    /** Takes the marks away, for a page that shows one of its lines itself (`looks`): the form would go to what is marked. Saving marks again. */
    unmark: () => mark({}),
    /** A draft was brought back. `discard` asks first. */
    broughtBack: isBack && !queued && savedAt !== null
      ? {
          savedAt,
          discard: () => void confirmAction(DISCARD_DRAFT).then(async (isSure) => {
            if (!isSure) return;
            await startOver({ keepsShop: false });
            latest.current.onStartOver?.();
          }),
        }
      : null,
    /** The refused document that is corrected here. `isGone`: it waits no longer. */
    correction: queued ? { isGone, reason: stuck?.refusal?.message ?? null, payload: stuck?.payload ?? null } : null,
    /** This is another document than the one before, which may have been kept under its key. */
    takeNewKey: () => setKey(newSaveKey()),
    /** The rows of the queue that are the document on this form: the one that it is saved as, and the refused one that it corrects. */
    ownRows,
    save,
    /** For components/QueueFoot. */
    foot: { saving, isReady, refusal: said?.refusal ?? null, marked: said?.marked ?? [], onLook: Object.keys(typed.marks).length > 0 ? typed.look : undefined },
  };
}
