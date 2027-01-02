/**
 * The work copy (lib/work-copy) of whoever is signed in: on the phone and in the memory. It belongs to one person in one company, nobody else can read it, and it goes
 * whenever they sign out, are signed out, or go on in another company (`clearQueryCache`, lib/query-client). It is no work of anybody: it makes room for what is not sent
 * yet (lib/room). Tested in work-copy-store.test.ts.
 *
 * Kept free of any import from `@/api/client`, as the sign-out needs it. lib/work-copy-read asks the server.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { COPY_PARTS, isNew, isUsable, packed, unpacked, withReceived, type CopyEntries, type CopyEntry, type CopyPart, type CopyRow } from '@/lib/work-copy';
import { useAuthStore } from '@/store/authStore';

export type CopyStorage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<unknown>;
  removeItem(key: string): Promise<unknown>;
  getAllKeys(): Promise<readonly string[]>;
};

type Person = { id: string; companyId: string };
const ownerKey = ({ id, companyId }: Person): string => `${companyId}:${id}`;
function personNow(): Person | null {
  const { user } = useAuthStore.getState();
  return user ? { id: user.id, companyId: user.companyId ?? 'none' } : null;
}

const PREFIX = 'work-copy:';
const keyOf = ({ id, companyId }: Person, part: CopyPart | 'old'): string => `${PREFIX}${companyId}:${part}:${id}`;

/** How things stood when a reading began. */
export type Reading = { generation: number; changes: Readonly<Record<CopyPart, number>> };

export class WorkCopyStore {
  /** Another number after each change, for the pages that show something of it. */
  version = 0;
  /** Counts up when everything is forgotten: what was begun before must not write any more. */
  private generation = 0;
  private owner = '';
  private entries = new Map<CopyPart, unknown>();
  /** What stands on the phone too, and is there after a restart. */
  private stored = new Set<CopyPart>();
  /** Something of it is known to be another thing on the server. Without an answer it is still used. */
  private old = new Set<CopyPart>();
  private changes: Record<CopyPart, number> = { products: 0, codes: 0, places: 0, orders: 0, suppliers: 0 };
  private opened: Promise<void> | null = null;
  private tail: Promise<unknown> = Promise.resolve();
  private listeners = new Set<() => void>();

  constructor(private storage: CopyStorage, private now: () => number = Date.now) {}

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.tail.then(work, work);
    this.tail = next.catch(() => undefined);
    return next;
  }

  /** Answers how to stop. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  private tell(): void {
    this.version += 1;
    this.listeners.forEach((listener) => listener());
  }

  private empty(owner: string): void {
    this.generation += 1;
    this.owner = owner;
    this.entries.clear();
    this.stored.clear();
    this.old.clear();
    this.opened = null;
  }
  private isTheirs(): boolean {
    const person = personNow();
    return person !== null && this.owner === ownerKey(person);
  }

  /** Reads what the phone has, once. Whoever needs a part right away waits for it. */
  open(): Promise<void> {
    const person = personNow();
    if (!person) return Promise.resolve();
    if (!this.isTheirs()) this.empty(ownerKey(person));
    const { generation } = this;
    this.opened ??= this.serial(() => this.load(person, generation));
    return this.opened;
  }

  private async load(person: Person, generation: number): Promise<void> {
    const read = (part: CopyPart | 'old') => this.storage.getItem(keyOf(person, part)).catch(() => null);
    const marks = await read('old');
    for (const part of COPY_PARTS) {
      const entry = unpacked(await read(part));
      if (generation !== this.generation) return;
      if (!entry || !isUsable(entry, this.now())) continue;
      this.stored.add(part);
      if (marks?.includes(`"${part}"`)) this.old.add(part);
      if (!this.entries.has(part)) this.entries.set(part, entry);
    }
    if (this.entries.size > 0) this.tell();
  }

  /** A part, while it is theirs and not too old. */
  get<P extends CopyPart>(part: P): CopyEntry<P> | undefined {
    const entry = this.isTheirs() ? (this.entries.get(part) as CopyEntry<P> | undefined) : undefined;
    return entry && isUsable(entry, this.now()) ? entry : undefined;
  }
  all(): CopyEntries {
    return { products: this.get('products'), codes: this.get('codes'), places: this.get('places'), orders: this.get('orders'), suppliers: this.get('suppliers') };
  }
  /** As good as an answer of the server: read lately, and nothing of it is known to have changed. */
  isNew(part: CopyPart): boolean {
    const entry = this.get(part);
    return entry !== undefined && !this.old.has(part) && isNew(part, entry, this.now());
  }
  /** Something of it has changed since it was read (`markOld`). */
  isMarkedOld(part: CopyPart): boolean {
    return this.old.has(part) && this.get(part) !== undefined;
  }
  /** It is there after a restart. */
  isStored(part: CopyPart): boolean {
    return this.stored.has(part) && this.get(part) !== undefined;
  }

  /** Before something is read from the server. */
  begin(): Reading {
    return { generation: this.generation, changes: { ...this.changes } };
  }
  /** The same person, in the same company, without a sign-out in between. */
  isStill({ generation }: Reading): boolean {
    return generation === this.generation && this.isTheirs();
  }
  /** Something of this part was changed on this phone meanwhile, so the answer can be from before. */
  hasChanged(part: CopyPart, { changes }: Reading): boolean {
    return changes[part] !== this.changes[part];
  }

  /** A part with all its pages, in place of the one before. */
  async put<P extends CopyPart>(part: P, rows: readonly CopyRow[P][], reading: Reading, isCut = false): Promise<void> {
    if (!this.isStill(reading)) return;
    const wasOld = this.old.delete(part);
    if (await this.keep(part, rows, this.now(), isCut)) {
      if (wasOld) await this.writeMarks();
    }
  }

  /** The server has nothing of it for this person, or not any more. */
  async drop(part: CopyPart, reading: Reading): Promise<void> {
    const person = personNow();
    if (!person || !this.isStill(reading) || !this.entries.has(part)) return;
    this.entries.delete(part);
    this.stored.delete(part);
    this.tell();
    await this.serial(() => this.storage.removeItem(keyOf(person, part)).catch(() => undefined));
  }

  /** Something that was made on this phone goes in at once. The part is as old as before. */
  async change<P extends CopyPart>(part: P, apply: (rows: readonly CopyRow[P][]) => readonly CopyRow[P][]): Promise<void> {
    this.changes[part] += 1;
    await this.open();
    const entry = this.get(part);
    if (entry) await this.keep(part, apply(entry.rows), entry.readAt, entry.isCut);
  }

  /** It is read anew as soon as the phone gets to it. Until then the server is asked before it. */
  async markOld(part: CopyPart): Promise<void> {
    this.changes[part] += 1;
    await this.open();
    if (this.old.has(part) || !this.isTheirs()) return;
    this.old.add(part);
    this.tell();
    await this.writeMarks();
  }

  /** A receipt against an order was posted: what came with it is not offered again. */
  async receive(orderId: string, came: Parameters<typeof withReceived>[2]): Promise<void> {
    // Side by side: whoever reads the orders anew right after this must find them old, also while they are still being written.
    await Promise.all([this.change('orders', (rows) => withReceived(rows, orderId, came)), this.markOld('orders')]);
  }

  /** Nobody sees anything of it from this moment on. Answers once it is gone from the phone. */
  forget(): Promise<void> {
    this.empty('');
    this.tell();
    return this.serial(() => this.removeAll());
  }
  /** Gives its room to work that is not sent yet. What is in the memory stays. */
  freeRoom(): Promise<void> {
    return this.serial(async () => {
      await this.removeAll();
      // Also what was on its way there until now.
      this.stored.clear();
    });
  }
  private async removeAll(): Promise<void> {
    try {
      const keys = (await this.storage.getAllKeys()).filter((key) => key.startsWith(PREFIX));
      await Promise.allSettled(keys.map((key) => this.storage.removeItem(key)));
    } catch {
      // A phone that cannot be read holds nobody up who signs out.
    }
  }

  /** False: it did not get onto the phone. Then it is there until the app is closed, and is not asked for again before. */
  private async keep<P extends CopyPart>(part: P, rows: readonly CopyRow[P][], readAt: number, isCut: boolean): Promise<boolean> {
    const person = personNow();
    const { generation } = this;
    const { text, entry } = packed(part, rows, readAt, isCut);
    this.entries.set(part, entry);
    this.tell();
    return this.serial(async () => {
      if (!person || generation !== this.generation) return false;
      try {
        await this.storage.setItem(keyOf(person, part), text);
      } catch {
        return false;
      }
      if (generation === this.generation) this.stored.add(part);
      return true;
    });
  }

  private writeMarks(): Promise<void> {
    const person = personNow();
    const { generation } = this;
    return this.serial(async () => {
      if (!person || generation !== this.generation) return;
      const key = keyOf(person, 'old');
      await (this.old.size > 0 ? this.storage.setItem(key, JSON.stringify([...this.old])) : this.storage.removeItem(key)).catch(() => undefined);
    });
  }
}

export const workCopy = new WorkCopyStore(AsyncStorage);
