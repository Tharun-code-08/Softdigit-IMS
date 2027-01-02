/**
 * Receipts and issues kept on the phone until the server has them. Only what was entered is kept,
 * never a stock figure. Each row keeps one key (its id), so sending it again cannot make a second
 * document; a row that asked for posting is posted once it is saved, under a key that is the same on
 * every try. A refused row keeps what the server said, to be corrected or deleted. A finished one keeps
 * only what the list shows of it (`lighten`), as all of this stands in one entry of the phone's store.
 *
 * No native imports: tested in offline-queue.test.ts. The app uses lib/warehouse-queue.
 */
import { describeError, NotSentError, type FieldErrors } from '@/lib/errors';
import { classifySaveError } from '@/lib/save-once';
import { textBytes, textMark } from '@/lib/text-mark';

export type QueuePath = '/goods-receipts' | '/goods-issues';

export type QueueRefusal = { message: string; status?: number; code?: string; fields: FieldErrors; reference?: string };

/** What the list says about a document beside its number. */
export type QueuedAbout = { /** Who it is from, or what it is for. */ name?: string; lines: number };

export type OfflineOperation = {
  /** The save's key. */
  id: string;
  /** "person:shop"; the person is the part before the colon. */
  owner: string;
  shopId: string;
  /** The rules it was saved under (see `stamp`). */
  config: string;
  path: QueuePath;
  /** What is sent. Empty in a finished row, and never missing: an earlier build reads it. */
  payload: Record<string, unknown>;
  /** A deleted row is 'done' with `discardedAt`, so nothing still waits for it. */
  state: 'pending' | 'conflict' | 'done';
  error?: string;
  /** The server's answer to the save, in rows of an earlier build. What counts of it stands in `documentId` and `documentNumber`. */
  result?: unknown;
  /** The company it was saved in; rows of an earlier build have none until the shop shows which. */
  companyId?: string;
  /** 'module': `config` holds only that section's rules. Absent: all the settings (an earlier build). */
  stamp?: 'module';
  /**
   * The shop whose settings `config` was made of, as a shop can have a section off that another one has on. Null: the person's own.
   * Absent: an earlier build, which always took those.
   */
  rulesOf?: string | null;
  /** Post it once it is saved ("Save & Post"). */
  post?: boolean;
  documentId?: string;
  documentNumber?: string;
  posted?: boolean;
  /** It is saved as a draft, because posting it was refused: why. */
  postError?: string;
  refusal?: QueueRefusal;
  /** A send of this key ended without an answer: the server may already hold it. */
  unanswered?: boolean;
  /** The form as it was, to open it again, and to count the pieces of what was sent in boxes until it is posted. */
  form?: unknown;
  savedAt?: number;
  discardedAt?: number;
  /** In a finished row, in place of what was sent: its mark, by which the same document saved again is known, and what the list says about it. */
  sent?: string;
  about?: QueuedAbout;
  /** The refused rows that this one was corrected from, the latest first. They are not on the phone any more. */
  replaced?: string[];
};

export type QueueStorage = { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<unknown> };

export type QueueRules = { config: string; stamp: 'module'; rulesOf: string | null };
/** The settings of today that a row is compared with: those of the shop it was saved under (`rulesShop`). */
export type RulesFor = (row: OfflineOperation) => object | Promise<object>;

export type QueueIo = {
  /** Sends the document; returns the server's answer. */
  create: (row: OfflineOperation) => Promise<unknown>;
  /** Posts the saved document, under the same key on every try. */
  post: (row: OfflineOperation) => Promise<unknown>;
  /** Whether the saved document is posted already (asked after a refused post). */
  isPosted: (row: OfflineOperation) => Promise<boolean>;
  /** Told of each row that now waits for the person: it was refused, or saved and not posted (`postError`). */
  onRefused?: (row: OfflineOperation) => void;
};

export const RULES_CHANGED_WORDS = 'The settings for this changed. Open it, check it and send it again.';
/** A deleted document stays listed this long. */
export const DISCARDED_KEPT_MS = 7 * 24 * 60 * 60 * 1000;
/** One entry of the store that is larger than about 2 MB cannot be read back on Android, and then nothing in it could be sent. */
export const MOST_BYTES = 1_500_000;
export const TOO_MUCH_WORDS = 'This phone holds too many documents that are not sent. Connect and send them first.';

/**
 * The whole settings as an earlier build stamped a queued document. The phone's switched-off sections,
 * the plan and what the server can do are left out, so none of them sends receipts and issues back for review.
 */
export function configFingerprint(config: object): string {
  const { phoneOff: _switches, plan: _plan, serverCan: _abilities, ...rules } = config as Record<string, unknown>;
  return JSON.stringify(rules);
}

/** The same text for the same content, whatever order the names come in. */
const stable = (value: unknown): string =>
  JSON.stringify(value, (_name, part: unknown) =>
    part && typeof part === 'object' && !Array.isArray(part)
      ? Object.fromEntries(Object.entries(part as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)))
      : part,
  );

/** What matters to a queued document: that section's own rules, and whether serial numbers are on. */
export function moduleStamp(config: object, path: QueuePath): string {
  const modules = (config as { modules?: Record<string, { usable?: boolean; config?: unknown } | undefined> }).modules;
  const module = modules?.[path.slice(1)];
  return stable({ usable: module?.usable === true, config: module?.config ?? null, serials: modules?.serials?.usable === true });
}

/** Whether a row was saved under the rules in force now. */
export function sameRules(row: Pick<OfflineOperation, 'config' | 'stamp' | 'path'>, config: object): boolean {
  if (row.stamp === 'module') return row.config === moduleStamp(config, row.path);
  try {
    return moduleStamp(JSON.parse(row.config) as object, row.path) === moduleStamp(config, row.path);
  } catch {
    return false;
  }
}

/**
 * The shop whose settings a row was saved under, or null for those without a shop. Like is compared with like: a receipt for one shop, made
 * while the person worked in another, has not "changed settings" because the two shops differ. `own`: the shop they belong to.
 */
export const rulesShop = (row: Pick<OfflineOperation, 'rulesOf'>, own: string | null): string | null => row.rulesOf ?? own;

/** Settings that are on the phone, each with the shop it was asked for. */
export type KeptRules<C> = { shopId: string | null; readAt: number; config: C };
/**
 * The settings that a document is saved under: the newest on the phone, which are those of the shop that the person works in. Right after
 * they have changed it there are none of that one without a signal, and those of another shop do as well: the document is compared
 * with the same ones later (`rulesShop`), and the server looks at its own shop in any case.
 */
export const rulesToSaveUnder = <C>(kept: readonly KeptRules<C>[]): KeptRules<C> | null => [...kept].sort((one, other) => other.readAt - one.readAt)[0] ?? null;

/** What a failed send means for the queue. */
export type SendFate =
  /** No word from the server, or it can take nothing just now: stop here and keep them all. */
  | 'stop'
  /** This one waits; the ones behind it are still tried. */
  | 'wait'
  /** The server said no. */
  | 'refused'
  /** The key already holds a save with other contents. */
  | 'key-used';

export function sendFate(error: unknown): SendFate {
  const { status } = describeError(error);
  // Signed out, too old a build or too many tries: nothing else will get through either.
  if (status === undefined || status === 401 || status === 426 || status === 429) return 'stop';
  const { end } = classifySaveError(error, false);
  if (end === 'key-used') return 'key-used';
  return end === 'unknown' ? 'wait' : 'refused';
}

function refusalOf(error: unknown): QueueRefusal {
  const { message, status, code, fields, reference } = describeError(error, 'Could not be sent.');
  return { message, fields, ...(status !== undefined ? { status } : {}), ...(code ? { code } : {}), ...(reference ? { reference } : {}) };
}

/** The saved document's id and number, from the server's answer. */
export function documentOf(result: unknown): { id?: string; number?: string } {
  const outer = result as { data?: unknown } | null | undefined;
  const doc = (outer?.data ?? outer) as { id?: unknown; grNumber?: unknown; giNumber?: unknown } | null | undefined;
  const number = doc?.grNumber ?? doc?.giNumber;
  return {
    ...(typeof doc?.id === 'string' ? { id: doc.id } : {}),
    ...(typeof number === 'string' ? { number } : {}),
  };
}

/** Its number, also in a row of an earlier build. */
export const numberOf = ({ documentNumber, result }: Pick<OfflineOperation, 'documentNumber' | 'result'>): string | undefined => documentNumber ?? documentOf(result).number;

export function aboutOf({ about, payload }: Pick<OfflineOperation, 'about' | 'payload'>): QueuedAbout {
  if (about) return about;
  // A finished row without it would otherwise keep every other one from being written.
  const { items, supplierName, issueType, issueReason } = (payload ?? {}) as { items?: unknown; supplierName?: string; issueType?: string; issueReason?: string };
  const name = supplierName ?? issueType ?? issueReason;
  return { ...(name ? { name } : {}), lines: Array.isArray(items) ? items.length : 0 };
}

const sentText = ({ path, payload }: Pick<OfflineOperation, 'path' | 'payload'>): string => JSON.stringify([path, payload]);
/** Whether the row is this very document, also when what was sent is not kept any more. */
const isSame = (row: OfflineOperation, document: OfflineOperation): boolean => (row.sent === undefined ? sentText(row) === sentText(document) : row.sent === textMark(sentText(document)));

/** Takes out of a finished row what nobody needs any more: of 60 lines that is 44 KB. Whatever still waits stays as it is. */
function lighten(row: OfflineOperation): void {
  if (row.state !== 'done' || row.sent !== undefined) return;
  const { id, number } = documentOf(row.result);
  row.documentId ??= id;
  row.documentNumber ??= number;
  row.sent = textMark(sentText(row));
  row.about = aboutOf(row);
  row.payload = {};
  row.config = '';
  for (const part of ['form', 'result', 'stamp', 'rulesOf', 'error', 'refusal', 'unanswered'] as const) delete row[part];
}

export const isUnsent = (row: Pick<OfflineOperation, 'state'>): boolean => row.state === 'pending' || row.state === 'conflict';

/** This person's rows of this company. */
export function rowsOf(userId: string, companyId: string): (row: OfflineOperation) => boolean {
  return (row) => row.owner.startsWith(`${userId}:`) && row.companyId === companyId;
}

/** What this person sees while in this company: its rows, and earlier rows whose company is not known yet. */
export function visibleRows(rows: OfflineOperation[], userId: string, companyId: string): OfflineOperation[] {
  return rows.filter((row) => row.owner.startsWith(`${userId}:`) && (!row.companyId || row.companyId === companyId));
}

/** Serialized durable writes; only document intents, never inventory balances. */
export class OfflineQueue {
  private tail: Promise<unknown> = Promise.resolve();
  private listeners = new Set<() => void>();
  constructor(private storage: QueueStorage, private key: string, private now: () => number = Date.now) {}

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.tail.then(work, work);
    this.tail = next.catch(() => undefined);
    return next;
  }

  async list(): Promise<OfflineOperation[]> {
    const raw = await this.storage.getItem(this.key);
    if (!raw) return [];
    const rows: unknown = JSON.parse(raw);
    if (!Array.isArray(rows)) throw new Error('Could not read what waits on this phone. Keep the app installed, and ask SoftDigit for help.');
    return rows as OfflineOperation[];
  }

  /** Tells `listener` of every change, once it stands on the phone. Answers how to stop. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  /** `most`: with more bytes than this nothing is written. */
  private async write(rows: OfflineOperation[], most?: number): Promise<void> {
    rows.forEach(lighten);
    const text = JSON.stringify(rows);
    if (most !== undefined && textBytes(text) > most) throw new Error(TOO_MUCH_WORDS);
    await this.storage.setItem(this.key, text);
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // What is drawn from the queue is no reason to lose a document.
      }
    }
  }

  /** Changes one row of this person's; throws when there is no such row. */
  private change(id: string, mine: (row: OfflineOperation) => boolean, apply: (row: OfflineOperation) => void) {
    return this.serial(async () => {
      const rows = await this.list();
      const row = rows.find((item) => item.id === id && mine(item));
      if (!row) throw new Error('That document is no longer on this phone.');
      apply(row);
      await this.write(rows);
    });
  }

  /** Adds a row. With `replaces`, the refused row it corrects is taken out in the same write. */
  enqueue(operation: OfflineOperation, options: { replaces?: string } = {}) {
    return this.serial(() => this.add(operation, options.replaces));
  }

  /**
   * A document saved from its form: added, or, where its key holds the same document already, given the latest choice of
   * posting, which counts while the server is not known to hold it (once saved, what was asked stands, as its post may
   * be on its way). Looked for and written in one step, so that the other button tapped meanwhile finds it. False, with
   * nothing changed: the key holds other contents.
   */
  put(operation: OfflineOperation, mine: (row: OfflineOperation) => boolean, options: { replaces?: string } = {}) {
    return this.serial(async () => {
      const rows = await this.list();
      // A deleted row is not on its way any more: the document is queued anew.
      const row = rows.find((item) => item.id === operation.id && mine(item) && !item.discardedAt);
      if (!row) {
        await this.add(operation, options.replaces);
        return true;
      }
      if (!isSame(row, operation)) return false;
      if (!row.documentId && isUnsent(row)) {
        row.post = operation.post;
        await this.write(rows);
      }
      return true;
    });
  }

  /** The write behind `enqueue` and `put`: only from inside `serial`. */
  private async add(operation: OfflineOperation, replaces?: string): Promise<void> {
    // A deleted document is never sent, so the same one saved again takes its place.
    let existing = (await this.list()).filter((row) => !(row.id === operation.id && row.discardedAt));
    if (existing.some((row) => row.id === operation.id)) throw new Error('Operation already queued');
    const old = replaces ? existing.find((row) => row.id === replaces) : undefined;
    if (old) {
      if (old.documentId || old.state !== 'conflict') throw new Error('That document is being sent or is saved already. Look in “Not sent yet”.');
      existing = existing.filter((row) => row !== old);
    }
    // Bound what is finished without ever evicting unresolved work.
    const unsent = existing.filter(isUnsent);
    const done = existing.filter((row) => row.state === 'done' && !row.discardedAt).slice(-50);
    const deleted = existing.filter((row) => row.discardedAt && this.now() - row.discardedAt < DISCARDED_KEPT_MS);
    const added = JSON.parse(JSON.stringify(operation)) as OfflineOperation;
    if (old) added.replaced = [old.id, ...(old.replaced ?? [])];
    // A correction takes the place of a row that is there already.
    await this.write([...unsent, ...done, ...deleted, added], old ? undefined : MOST_BYTES);
  }

  /** Puts a refused row back in line, under the rules in force now. */
  sendAgain(id: string, mine: (row: OfflineOperation) => boolean, rules: QueueRules) {
    return this.change(id, mine, (row) => {
      if (row.state !== 'conflict') throw new Error('Conflict not found');
      row.state = 'pending';
      row.config = rules.config;
      row.stamp = rules.stamp;
      row.rulesOf = rules.rulesOf;
      delete row.error;
      delete row.refusal;
    });
  }

  /** Deletes a refused row. The screen first makes sure the server does not hold it. */
  discard(id: string, mine: (row: OfflineOperation) => boolean) {
    return this.change(id, mine, (row) => {
      if (row.state !== 'conflict' || row.documentId) throw new Error('Only a document that needs fixing can be deleted.');
      row.state = 'done';
      row.discardedAt = this.now();
      delete row.form;
      delete row.refusal;
    });
  }

  /** Takes a row off the phone: one the server refused while its form is still open (the form holds what was typed). */
  remove(id: string) {
    return this.serial(async () => {
      const rows = await this.list();
      await this.write(rows.filter((row) => row.id !== id));
    });
  }

  /** Takes every matching row off the phone, whatever became of it (at sign-out); how many went. */
  removeWhere(match: (row: OfflineOperation) => boolean): Promise<number> {
    return this.serial(async () => {
      const rows = await this.list();
      const kept = rows.filter((row) => !match(row));
      if (kept.length !== rows.length) await this.write(kept);
      return rows.length - kept.length;
    });
  }

  /** The server turned out to hold it. One that asked for posting goes back in line to be posted. */
  markSaved(id: string, mine: (row: OfflineOperation) => boolean, documentId: string) {
    return this.change(id, mine, (row) => {
      row.documentId = documentId;
      row.state = row.post ? 'pending' : 'done';
      delete row.error;
      delete row.refusal;
    });
  }

  /** Gives rows of an earlier build to the company whose shop they are for. */
  adopt(userId: string, companyId: string, shopIds: ReadonlySet<string>) {
    return this.serial(async () => {
      const rows = await this.list();
      const theirs = rows.filter((row) => !row.companyId && row.owner.startsWith(`${userId}:`) && shopIds.has(row.shopId));
      for (const row of theirs) row.companyId = companyId;
      if (theirs.length > 0) await this.write(rows);
    });
  }

  /** Sends what is waiting, oldest first, and posts what asked for it. Nothing more is sent once the settings for a row cannot be read. */
  sync(mine: (row: OfflineOperation) => boolean, rulesFor: RulesFor, io: QueueIo) {
    return this.serial(async () => {
      const rows = await this.list();
      for (const row of rows) {
        if (row.state !== 'pending' || !mine(row)) continue;
        if (!row.documentId) {
          let rules: object;
          try {
            rules = await rulesFor(row);
          } catch {
            break;
          }
          const sent = await this.sendOne(row, rules, io, () => this.write(rows));
          await this.write(rows);
          if (row.refusal) io.onRefused?.(row);
          if (sent === 'stop') break;
          if (sent !== 'post') continue;
        }
        const posted = await this.postOne(row, io);
        await this.write(rows);
        if (row.postError) io.onRefused?.(row);
        if (posted === 'stop') break;
      }
      return rows;
    });
  }

  private async sendOne(row: OfflineOperation, config: object, io: QueueIo, keep: () => Promise<unknown>): Promise<'stop' | 'next' | 'post'> {
    if (!sameRules(row, config)) {
      row.state = 'conflict';
      row.error = RULES_CHANGED_WORDS;
      row.refusal = { message: RULES_CHANGED_WORDS, code: 'RULES_CHANGED', fields: {} };
      return 'next';
    }
    // Written before it leaves: an app closed mid-send must not come back thinking nothing went out.
    const unansweredBefore = row.unanswered === true;
    row.unanswered = true;
    await keep();
    let result: unknown;
    try {
      result = await io.create(row);
    } catch (error) {
      const fate = sendFate(error);
      const refusal = refusalOf(error);
      row.error = refusal.message;
      if (fate === 'refused' || fate === 'key-used') {
        row.state = 'conflict';
        row.refusal = refusal;
        // A clean refusal of the only send: nothing was saved under this key.
        if (fate === 'refused' && !unansweredBefore) delete row.unanswered;
        return 'next';
      }
      if (error instanceof NotSentError && !unansweredBefore) delete row.unanswered;
      // Not known: it keeps its key and is sent again.
      return fate === 'stop' ? 'stop' : 'next';
    }
    delete row.unanswered;
    const document = documentOf(result);
    if (document.id) row.documentId = document.id;
    if (document.number) row.documentNumber = document.number;
    delete row.error;
    delete row.refusal;
    if (row.post && row.documentId) {
      // Kept before posting, so that a closed app only has the post left to do. With its form, which knows how many pieces are in the boxes that were sent: a finished
      // row is without one (`lighten`).
      return 'post';
    }
    row.state = 'done';
    return 'next';
  }

  private async postOne(row: OfflineOperation, io: QueueIo): Promise<'stop' | 'next'> {
    try {
      await io.post(row);
      row.posted = true;
    } catch (error) {
      const fate = sendFate(error);
      const refusal = refusalOf(error);
      row.error = refusal.message;
      if (fate === 'stop') return 'stop';
      if (fate === 'wait') return 'next';
      let posted: boolean;
      try {
        posted = await io.isPosted(row);
      } catch (checkError) {
        const check = sendFate(checkError);
        if (check === 'stop') return 'stop';
        if (check !== 'refused') return 'next';
        // The draft can no longer be read (deleted, or not allowed): the row is finished, with the reason.
        posted = false;
      }
      // It is in the books as a draft: said so, and posted from its own page.
      if (posted) row.posted = true;
      else row.postError = refusal.message;
    }
    delete row.error;
    row.state = 'done';
    return 'next';
  }
}
