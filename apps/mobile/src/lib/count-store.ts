/**
 * The sheets (lib/count-sheet): each count that somebody is at, as it was read last, so that counting goes on without a signal also after the app was closed.
 * Like the work copy they belong to one person in one company, go at every sign-out and change of company (`clearQueryCache`, lib/query-client), and make room
 * for what is not sent yet (lib/room). The numbers that wait are not in them: those are work, and stand in lib/count-numbers.
 *
 * Kept free of any import from `@/api/client`, as the sign-out needs it. Tested in count-store.test.ts.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { MOST_SHEET_BYTES, openedSheet, packedSheet, sheetsToDrop, sizeOf, withSavedItems } from '@/lib/count-sheet';
import type { Stocktake, StocktakeItem } from '@/lib/stock-count';
import { useAuthStore } from '@/store/authStore';

export type SheetStorage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<unknown>;
  removeItem(key: string): Promise<unknown>;
  getAllKeys(): Promise<readonly string[]>;
};

type Person = { id: string; companyId: string };
function personNow(): Person | null {
  const { user } = useAuthStore.getState();
  return user ? { id: user.id, companyId: user.companyId ?? 'none' } : null;
}

const PREFIX = 'count-sheet:';
const keyOf = ({ id, companyId }: Person, countId: string): string => `${PREFIX}${companyId}:${countId}:${id}`;
/** Each number that arrives changes the sheet. It is written once for all of this time. */
const WRITE_AFTER_MS = 5_000;

export type Sheet = { count: Stocktake; readAt: number; bytes: number };
/** How things stood when a reading began. */
export type SheetReading = { generation: number; changes: number };

export class CountSheets {
  /** Another number after each change, for the pages that show something of it. */
  version = 0;
  /** Whether numbers wait for this count: then its sheet is the last one to go. */
  isInUse: (countId: string) => boolean = () => false;
  /** Counts up when everything is forgotten: what was begun before must not write any more. */
  private generation = 0;
  private owner = '';
  private sheets = new Map<string, Sheet>();
  private tooLarge = new Set<string>();
  /** Lines that were answered, by the count: a reading that began before is older than the sheet. */
  private changes = new Map<string, number>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private opened: Promise<void> | null = null;
  private tail: Promise<unknown> = Promise.resolve();
  private listeners = new Set<() => void>();

  constructor(private storage: SheetStorage, private now: () => number = Date.now, private writeAfter = WRITE_AFTER_MS) {}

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
    this.sheets.clear();
    this.tooLarge.clear();
    this.changes.clear();
    this.timers.forEach((timer) => clearTimeout(timer));
    this.timers.clear();
    this.opened = null;
  }
  private isTheirs(): boolean {
    const person = personNow();
    return person !== null && this.owner === `${person.companyId}:${person.id}`;
  }

  /** Reads what the phone has, once. */
  open(): Promise<void> {
    const person = personNow();
    if (!person) return Promise.resolve();
    if (!this.isTheirs()) this.empty(`${person.companyId}:${person.id}`);
    const { generation } = this;
    this.opened ??= this.serial(() => this.load(person, generation));
    return this.opened;
  }

  private async load({ id, companyId }: Person, generation: number): Promise<void> {
    const keys = (await this.keys()).filter((key) => key.startsWith(`${PREFIX}${companyId}:`) && key.endsWith(`:${id}`));
    for (const key of keys) {
      const text = await this.storage.getItem(key).catch(() => null);
      if (generation !== this.generation) return;
      const sheet = openedSheet(text);
      if (sheet && !this.sheets.has(sheet.count.id)) this.sheets.set(sheet.count.id, { ...sheet, bytes: sizeOf(text ?? '') });
    }
    if (this.sheets.size > 0) this.tell();
  }

  get(countId: string): Sheet | undefined {
    return this.isTheirs() ? this.sheets.get(countId) : undefined;
  }
  /** The newest first. */
  all(): Sheet[] {
    return this.isTheirs() ? [...this.sheets.values()].sort((one, other) => other.readAt - one.readAt) : [];
  }
  /** There is no room for it, so it is counted with a signal. */
  isTooLarge(countId: string): boolean {
    return this.isTheirs() && this.tooLarge.has(countId);
  }

  /** Before a count is read from the server. */
  begin(countId: string): SheetReading {
    // It says whose they are from here on.
    void this.open();
    return { generation: this.generation, changes: this.changes.get(countId) ?? 0 };
  }

  /** The count as it was just read. */
  async put(count: Stocktake, reading: SheetReading): Promise<void> {
    await this.open();
    // Of a reading from before the last answers the next one has more.
    if (reading.generation !== this.generation || !this.isTheirs() || reading.changes !== (this.changes.get(count.id) ?? 0)) return;
    await this.write(count, this.now());
  }

  /** The lines as they were answered. */
  change(countId: string, items: readonly StocktakeItem[], status?: string): void {
    this.changes.set(countId, (this.changes.get(countId) ?? 0) + 1);
    const sheet = this.get(countId);
    if (!sheet) return;
    this.sheets.set(countId, { ...sheet, count: withSavedItems(sheet.count, items, status) });
    this.tell();
    if (this.timers.has(countId)) return;
    this.timers.set(countId, setTimeout(() => {
      this.timers.delete(countId);
      const now = this.get(countId);
      if (now) void this.write(now.count, now.readAt);
    }, this.writeAfter));
  }

  /** Writes what was answered at once, such as when the app is put away: it can be closed before the time is over. */
  flush(): void {
    for (const [countId, timer] of [...this.timers]) {
      clearTimeout(timer);
      this.timers.delete(countId);
      const now = this.get(countId);
      if (now) void this.write(now.count, now.readAt);
    }
  }

  /** The count is over, or it is not for this person any more. */
  async drop(countId: string): Promise<void> {
    await this.open();
    const person = personNow();
    if (!person || !this.isTheirs() || !this.sheets.delete(countId)) return;
    this.tell();
    await this.serial(() => this.storage.removeItem(keyOf(person, countId)).catch(() => undefined));
  }

  private async write(count: Stocktake, readAt: number): Promise<void> {
    const person = personNow();
    if (!person) return;
    const text = packedSheet(count, readAt);
    const bytes = sizeOf(text);
    const isTooLarge = bytes > MOST_SHEET_BYTES;
    if (isTooLarge) {
      this.tooLarge.add(count.id);
      this.sheets.delete(count.id);
    } else {
      this.tooLarge.delete(count.id);
      this.sheets.set(count.id, { count, readAt, bytes });
    }
    const others = [...this.sheets].filter(([id]) => id !== count.id).map(([countId, sheet]) => ({ countId, readAt: sheet.readAt, bytes: sheet.bytes, isInUse: this.isInUse(countId) }));
    const gone = isTooLarge ? [count.id] : sheetsToDrop(others, bytes);
    gone.forEach((id) => this.sheets.delete(id));
    this.tell();
    const { generation } = this;
    await this.serial(async () => {
      if (generation !== this.generation) return;
      for (const id of gone) await this.storage.removeItem(keyOf(person, id)).catch(() => undefined);
      // Without room it is there until the app is closed.
      if (!isTooLarge) await this.storage.setItem(keyOf(person, count.id), text).catch(() => undefined);
    });
  }

  /** Nobody sees anything of it from this moment on. Answers once it is gone from the phone. */
  forget(): Promise<void> {
    this.empty('');
    this.tell();
    return this.serial(() => this.removeAll());
  }
  /** Gives its room to work that is not sent yet. What is in the memory stays. */
  freeRoom(): Promise<void> {
    return this.serial(() => this.removeAll());
  }
  private async removeAll(): Promise<void> {
    await Promise.allSettled((await this.keys()).map((key) => this.storage.removeItem(key)));
  }
  private async keys(): Promise<string[]> {
    try {
      return (await this.storage.getAllKeys()).filter((key) => key.startsWith(PREFIX));
    } catch {
      // A phone that cannot be read holds nobody up who counts, or signs out.
      return [];
    }
  }
}

export const countSheets = new CountSheets(AsyncStorage);
