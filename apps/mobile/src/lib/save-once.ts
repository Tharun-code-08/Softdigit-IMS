/**
 * Saving once. A save has one of three ends: saved, refused (with the reason), or not known yet. In
 * the third case the same key and the same body are kept, the server is asked what became of them,
 * and a new key is taken only when the person says so. The key and the exact body are written to
 * the phone before anything is sent, so a closed app comes back to the same unfinished save.
 *
 * No native imports: tested in save-once.test.ts. Screens use hooks/use-save-once.
 */
import { describeError, NotSentError, type Refusal } from '@/lib/errors';
import type { DraftStorage } from '@/lib/form-draft';

/** The header the server reads a save's key from. */
export const IDEMPOTENCY_HEADER = 'X-Idempotency-Key';
export const idempotencyHeaders = (key: string): Record<string, string> => ({ [IDEMPOTENCY_HEADER]: key });

/** The server takes 1 to 128 printable characters without spaces. */
export const usableKey = (key: unknown): key is string => typeof key === 'string' && /^[\x21-\x7E]{1,128}$/.test(key);

/** The kinds of record the server can say it saved under a key. */
export type SaveKind =
  | 'invoice' | 'sales-order' | 'purchase-order' | 'goods-receipt' | 'stock-transfer' | 'till-sale' | 'goods-issue'
  | 'goods-issue-return' | 'payment' | 'supplier-payment' | 'credit-note' | 'delivery-note' | 'eway-bill'
  | 'material-request' | 'supplier-return' | 'sales-quotation' | 'supplier-bill' | 'supplier' | 'customer' | 'product'
  | 'customer-return' | 'damage-report' | 'stock-count' | 'payment-request' | 'approval-comment' | 'store-day'
  | 'record-comment' | 'customer-refund' | 'crm-lead' | 'crm-deal' | 'crm-task' | 'crm-step' | 'user-invite' | 'cash-expense';

const ROUTES: Partial<Record<SaveKind, string>> = {
  invoice: '/invoices',
  'till-sale': '/invoices',
  'sales-order': '/sales-orders',
  'purchase-order': '/purchase-orders',
  'goods-receipt': '/goods-receipts',
  'stock-transfer': '/stock-transfers',
  'goods-issue': '/goods-issues',
  payment: '/payments',
  'supplier-payment': '/supplier-payments',
  'credit-note': '/credit-notes',
  'delivery-note': '/delivery-notes',
  'eway-bill': '/eway-bills',
  'material-request': '/material-requests',
  'supplier-return': '/supplier-returns',
  'sales-quotation': '/quotations',
  'supplier-bill': '/supplier-bills',
  supplier: '/suppliers',
  customer: '/customers',
  product: '/products',
  'customer-return': '/returns',
  'damage-report': '/damaged-stock',
  'stock-count': '/stock-count',
};

/** The page of a saved record, or null where the phone has no page for that kind. */
export function savedRoute(kind: string, id: string): string | null {
  const base = ROUTES[kind as SaveKind];
  return base && /^[A-Za-z0-9-]{1,64}$/.test(id) ? `${base}/${id}` : null;
}

/**
 * The page of what the server holds under the key of a form. `own`: where the form goes after a save. It can say more about the same page, such as the
 * shop in which the server looks for an e-way bill. What was saved can be of another kind than the form makes: then it does not count.
 */
export function foundRoute(found: { kind: string; id: string } | null, own?: (id: string) => unknown): string | null {
  const page = found && savedRoute(found.kind, found.id);
  if (!page) return null;
  const said = own?.(found.id);
  return typeof said === 'string' && (said === page || said.startsWith(`${page}?`)) ? said : page;
}

export type SaveCheck = { saved: true; kind: SaveKind; id: string } | { saved: false };

/** Reads the server's answer to "was this key saved?"; throws when it is not an answer to that. */
export function readCheck(data: unknown): SaveCheck {
  const answer = data as { saved?: unknown; kind?: unknown; id?: unknown } | null | undefined;
  if (answer?.saved === true && typeof answer.kind === 'string' && typeof answer.id === 'string') {
    return { saved: true, kind: answer.kind as SaveKind, id: answer.id };
  }
  if (answer?.saved === false) return { saved: false };
  throw new Error('The server did not say whether it was saved.');
}

export type SaveFailure = {
  end: 'refused' | 'unknown' | 'key-used';
  /** The server says the first request is still being worked on. */
  inProgress: boolean;
};

/**
 * What a failed send means. `unresolvedBefore` says that an earlier send of this key ended without an
 * answer: then a refusal to let us in (signed out, not allowed, too old, too many tries) says
 * nothing about that earlier send.
 */
export function classifySaveError(error: unknown, unresolvedBefore: boolean): SaveFailure {
  const failure = (end: SaveFailure['end'], inProgress = false): SaveFailure => ({ end, inProgress });
  if (error instanceof NotSentError) return failure(unresolvedBefore ? 'unknown' : 'refused');
  const { status, code } = describeError(error);
  if (code === 'SAVE_IN_PROGRESS') return failure('unknown', true);
  if (code === 'IDEMPOTENCY_KEY_REUSED') return failure('key-used');
  if (status === undefined || status < 400 || status >= 500 || status === 408) return failure('unknown');
  if (status === 401 || status === 403 || status === 426 || status === 429) return failure(unresolvedBefore ? 'unknown' : 'refused');
  return failure('refused');
}

/** What is kept on the phone from before the first send until the save is settled. */
export type SaveRecord<B> = {
  v: 1;
  key: string;
  body: B;
  firstSentAt: number;
  /** The server holds other contents under this key: a save found under it is not this one. */
  keyUsed?: true;
};

const DAY = 24 * 60 * 60 * 1000;
/** After this the phone only checks; it no longer sends the same save again. */
export const RESEND_FOR_MS = 30 * DAY;
/** The server forgets a key after this, so there is nothing left to ask. */
export const FORGET_AFTER_MS = 90 * DAY;

/** One record per company, person and form (and record the form is about). Null: not kept. */
export function saveRecordKey(companyId: string | null | undefined, userId: string | null | undefined, form: string | null): string | null {
  return userId && form ? `save-once:${companyId ?? 'none'}:${userId}:${form}` : null;
}

export async function readRecord<B>(storage: DraftStorage, key: string, now: number): Promise<SaveRecord<B> | null> {
  try {
    const raw = await storage.getItem(key);
    if (!raw) return null;
    const record = JSON.parse(raw) as Partial<SaveRecord<B>>;
    if (record?.v !== 1 || !usableKey(record.key) || typeof record.firstSentAt !== 'number' || record.body === undefined) return null;
    if (now - record.firstSentAt > FORGET_AFTER_MS) {
      await storage.removeItem(key);
      return null;
    }
    return record as SaveRecord<B>;
  } catch {
    return null;
  }
}

export type SavePhase = 'loading' | 'ready' | 'sending' | 'unknown' | 'checking' | 'saved';
export type UnknownWhy = 'no-answer' | 'in-progress' | 'key-used';

export type UnknownSave<B> = {
  /** Exactly what was sent: the held form shows this, and "save again" sends it. */
  body: B;
  firstSentAt: number;
  why: UnknownWhy;
  canResend: boolean;
  /** What the last check or resend came to, in words. */
  note: string | null;
  /** With 'key-used': what the server holds under the key. It is not what was sent from here. */
  found: { kind: SaveKind; id: string } | null;
  /** The server refused to take it and the save is kept (`keepRefused`): why. */
  refused: string | null;
};

export type SaveState<B> = {
  phase: SavePhase;
  key: string;
  refusal: Refusal | null;
  unknown: UnknownSave<B> | null;
};

export type Saved<R> =
  | { via: 'send'; key: string; result: R }
  /** `earlierSince`: found for a save sent on an earlier visit, not one made just now. */
  | { via: 'check'; key: string; kind: SaveKind; id: string; earlierSince?: number };

export type SaveEnd<R> =
  | { end: 'saved'; saved: Saved<R> }
  | { end: 'refused'; refusal: Refusal }
  | { end: 'unknown' }
  /** Nothing was done: already busy, or not the moment for it. */
  | { end: 'ignored' };

export const NOT_FOUND_YET = 'Nothing is saved yet. It may still be on its way.';
export const NOT_SENT_OFFLINE = 'You’re offline. Nothing was sent. Try again when you’re connected.';
export const STILL_OFFLINE = 'You’re offline. Try again when you’re connected.';
export const OTHER_SAVED = 'Something else was saved under this form. What you see here was not saved.';

export type SaveOnceDeps<B, R> = {
  storage: DraftStorage;
  /** From `saveRecordKey`; null keeps nothing on the phone. */
  recordKey: string | null;
  send: (body: B, key: string) => Promise<R>;
  check: (key: string) => Promise<SaveCheck>;
  makeKey: () => string;
  isOnline?: () => boolean;
  now?: () => number;
  /** Called once for a save the server holds, however it was found. */
  onSaved?: (saved: Saved<R>) => void | Promise<void>;
  /** A refusal does not erase the kept save (a sale set aside): it stays, with the reason. */
  keepRefused?: boolean;
};

export class SaveOnce<B, R> {
  private state: SaveState<B>;
  private record: SaveRecord<B> | null = null;
  /** The record was on the phone when the form opened. */
  private fromEarlier = false;
  private listeners = new Set<() => void>();

  constructor(private deps: SaveOnceDeps<B, R>) {
    this.state = { phase: 'loading', key: deps.makeKey(), refusal: null, unknown: null };
  }

  getState = (): SaveState<B> => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private set(patch: Partial<SaveState<B>>): void {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  private online(): boolean {
    return this.deps.isOnline?.() ?? true;
  }

  /** Call once, when the form opens: an unfinished save comes back held, and is asked about. */
  async load(): Promise<void> {
    if (this.state.phase !== 'loading') return;
    const record = this.deps.recordKey ? await readRecord<B>(this.deps.storage, this.deps.recordKey, this.now()) : null;
    if (this.state.phase !== 'loading') return;
    if (!record) {
      this.set({ phase: 'ready' });
      return;
    }
    this.record = record;
    this.fromEarlier = true;
    this.set({ key: record.key });
    this.hold(record, record.keyUsed ? 'key-used' : 'no-answer', null);
    if (this.online()) await this.check();
  }

  async submit(body: B): Promise<SaveEnd<R>> {
    if (this.state.phase !== 'ready') return { end: 'ignored' };
    if (!this.online()) {
      const refusal = describeError(new NotSentError(NOT_SENT_OFFLINE));
      this.set({ refusal });
      return { end: 'refused', refusal };
    }
    // Before any await, so that a second tap finds the form busy.
    this.set({ phase: 'sending', refusal: null });
    const record: SaveRecord<B> = { v: 1, key: this.state.key, body, firstSentAt: this.now() };
    this.record = record;
    this.fromEarlier = false;
    await this.keep(record);
    return this.attempt(record, false);
  }

  /** "Save again": the same body under the same key. */
  async resend(): Promise<SaveEnd<R>> {
    const { phase, unknown } = this.state;
    const record = this.record;
    if (phase !== 'unknown' || !unknown?.canResend || !record) return { end: 'ignored' };
    if (!this.online()) {
      this.hold(record, unknown.why, STILL_OFFLINE, { refused: unknown.refused });
      return { end: 'unknown' };
    }
    this.set({ phase: 'sending', refusal: null });
    return this.attempt(record, true);
  }

  /** "Check": asks the server whether it holds a save under this key. */
  async check(): Promise<SaveEnd<R>> {
    const { phase, unknown } = this.state;
    const record = this.record;
    if (phase !== 'unknown' || !unknown || !record) return { end: 'ignored' };
    this.set({ phase: 'checking' });
    try {
      const found = await this.deps.check(record.key);
      // "Start a new one" was tapped while asking: the answer is about a save the form no longer holds.
      if (this.dropped(record)) return { end: 'ignored' };
      if (found.saved && unknown.why !== 'key-used') {
        return this.succeed(record, {
          via: 'check',
          key: record.key,
          kind: found.kind,
          id: found.id,
          ...(this.fromEarlier ? { earlierSince: record.firstSentAt } : {}),
        });
      }
      if (found.saved) this.hold(record, unknown.why, OTHER_SAVED, { found: { kind: found.kind, id: found.id } });
      else this.hold(record, unknown.why, unknown.refused ? null : NOT_FOUND_YET, { refused: unknown.refused });
    } catch (error) {
      if (this.dropped(record)) return { end: 'ignored' };
      this.hold(record, unknown.why, `Couldn’t check. ${describeError(error).message}`, { found: unknown.found, refused: unknown.refused });
    }
    return { end: 'unknown' };
  }

  /** "Start a new one", after the warning: the old key is given up and may already have saved. */
  async startNew(): Promise<void> {
    // Not before an unfinished save has been looked for, nor once it is saved. While one is being sent or asked
    // about it works too, so that nobody waits, and also when a refusal has just come in: the caller may have
    // kept the old key elsewhere, so it is never used again here.
    if (this.state.phase === 'loading' || this.state.phase === 'saved') return;
    const record = this.record;
    this.record = null;
    this.set({ phase: 'ready', key: this.deps.makeKey(), refusal: null, unknown: null });
    if (record) await this.forget(record.key);
  }

  private dropped(record: SaveRecord<B>): boolean {
    return this.record?.key !== record.key;
  }

  /** After a save, for a screen that stays open for the next one. */
  again(): void {
    if (this.state.phase !== 'saved') return;
    this.record = null;
    this.set({ phase: 'ready', key: this.deps.makeKey(), refusal: null, unknown: null });
  }

  /** A draft from an earlier build carried its own key: keep using it, as it may have been sent. */
  adoptKey(key: unknown): void {
    if (this.record || !usableKey(key) || (this.state.phase !== 'ready' && this.state.phase !== 'loading')) return;
    this.set({ key });
  }

  clearRefusal(): void {
    if (this.state.refusal) this.set({ refusal: null });
  }

  private async attempt(record: SaveRecord<B>, unresolvedBefore: boolean): Promise<SaveEnd<R>> {
    let result: R;
    try {
      result = await this.deps.send(record.body, record.key);
    } catch (error) {
      if (this.dropped(record)) return { end: 'ignored' };
      return this.failed(record, error, unresolvedBefore);
    }
    // Set aside meanwhile: the copy that was kept finds it, and this form has moved on.
    if (this.dropped(record)) return { end: 'ignored' };
    return this.succeed(record, { via: 'send', key: record.key, result });
  }

  private async failed(record: SaveRecord<B>, error: unknown, unresolvedBefore: boolean): Promise<SaveEnd<R>> {
    const { end, inProgress } = classifySaveError(error, unresolvedBefore);
    const refusal = describeError(error);

    if (end === 'refused') {
      // An earlier send went unanswered, so ask before saying that nothing was saved.
      if (unresolvedBefore) {
        const found = await this.ask(record.key);
        if (this.dropped(record)) return { end: 'ignored' };
        if (found?.saved) return this.succeed(record, { via: 'check', key: record.key, kind: found.kind, id: found.id });
        if (!found) {
          this.hold(record, 'no-answer', refusal.message);
          return { end: 'unknown' };
        }
      }
      if (this.deps.keepRefused) {
        this.hold(record, 'no-answer', null, { refused: refusal.message });
        this.set({ refusal });
        return { end: 'refused', refusal };
      }
      this.record = null;
      await this.forget(record.key);
      this.set({ phase: 'ready', refusal, unknown: null });
      return { end: 'refused', refusal };
    }

    if (end === 'key-used') {
      // Kept with the record: after a restart, a save found under this key must not pass for this one.
      const marked: SaveRecord<B> = { ...record, keyUsed: true };
      this.record = marked;
      await this.keep(marked);
      if (this.dropped(marked)) return { end: 'ignored' };
      this.hold(marked, 'key-used', refusal.message);
    } else {
      this.hold(record, inProgress ? 'in-progress' : 'no-answer', inProgress || unresolvedBefore ? refusal.message : null);
    }
    // Ask straight away: the answer is often "yes, it is saved".
    if (this.online()) return this.check();
    return { end: 'unknown' };
  }

  private async ask(key: string): Promise<SaveCheck | null> {
    try {
      return await this.deps.check(key);
    } catch {
      return null;
    }
  }

  private hold(record: SaveRecord<B>, why: UnknownWhy, note: string | null, extra: { found?: UnknownSave<B>['found']; refused?: string | null } = {}): void {
    // Sending again under a key the server holds with other contents would only be refused again.
    const canResend = why !== 'key-used' && this.now() - record.firstSentAt <= RESEND_FOR_MS;
    const unknown = { body: record.body, firstSentAt: record.firstSentAt, why, canResend, note, found: extra.found ?? null, refused: extra.refused ?? null };
    this.set({ phase: 'unknown', refusal: null, unknown });
  }

  private async succeed(record: SaveRecord<B>, saved: Saved<R>): Promise<SaveEnd<R>> {
    this.record = null;
    await this.forget(record.key);
    this.set({ phase: 'saved', refusal: null, unknown: null });
    try {
      await this.deps.onSaved?.(saved);
    } catch {
      // The save stands whatever the screen does next.
    }
    return { end: 'saved', saved };
  }

  private async keep(record: SaveRecord<B>): Promise<void> {
    if (!this.deps.recordKey) return;
    try {
      await this.deps.storage.setItem(this.deps.recordKey, JSON.stringify(record));
    } catch {
      // Storage is full or broken: the key is still held in memory while the screen is open.
    }
  }

  /** Removes the kept record, unless another one has taken its place. */
  private async forget(key: string): Promise<void> {
    const at = this.deps.recordKey;
    if (!at) return;
    try {
      const raw = await this.deps.storage.getItem(at);
      if (raw && (JSON.parse(raw) as { key?: unknown }).key === key) await this.deps.storage.removeItem(at);
    } catch {
      // Left behind, it is asked about once more and then found saved.
    }
  }
}

/**
 * "Start a new one" from a screen: the new key is taken, then the form is emptied (`empty`), so that nothing of the old
 * save is left to be sent again by one tap. With a used key what is on screen was never saved: it stays (`keep`).
 */
export async function startAfresh(
  save: { unknown: { why: UnknownWhy } | null; startNew: () => unknown },
  form: { empty?: () => unknown; keep?: () => unknown },
): Promise<void> {
  // Read first: taking the new key forgets why the save was held.
  const kept = save.unknown?.why === 'key-used';
  await save.startNew();
  await (kept ? form.keep : form.empty)?.();
}
