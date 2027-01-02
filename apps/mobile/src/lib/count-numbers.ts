/**
 * The numbers of stock counts that the server does not have yet (lib/count-sheet), on the phone until it has answered for each. They are work of the person, so a
 * sign-out asks about them. Everything stands in the memory first, as scans come faster than the phone writes.
 *
 * All of them stand in one entry of the phone's store, as the other work that waits. No native imports: tested in count-store.test.ts. The app uses
 * lib/send-counts.
 */
import { asWaitingRow, isEmptyEntry, sizeOf, type CountEntry, type KeptNumber } from '@/lib/count-sheet';
import { MOST_BYTES, TOO_MUCH_WORDS, type QueueStorage } from '@/lib/offline-queue';
import type { WaitingRow } from '@/lib/waiting-rules';

export type CountOf = { userId: string; companyId: string; countId: string };
const isOf = (entry: CountEntry, { userId, companyId, countId }: CountOf): boolean => entry.userId === userId && entry.companyId === companyId && entry.countId === countId;

export class CountNumbers {
  /** Another number after each change, for the pages that show something of it. */
  version = 0;
  /** The last try to send some came to nothing. */
  isStuck = false;
  /** What the phone holds cannot be read, so nothing is taken. */
  isBroken = false;
  private entries: CountEntry[] = [];
  private isOpen = false;
  private opening: Promise<void> | null = null;
  private tail: Promise<unknown> = Promise.resolve();
  /** One that has not begun yet: it will have all that is there by then. */
  private nextWrite: Promise<void> | null = null;
  private listeners = new Set<() => void>();

  constructor(private storage: QueueStorage, private key: string, private changed: () => void = () => undefined) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  private tell(): void {
    this.version += 1;
    this.listeners.forEach((listener) => listener());
  }

  /** Reads them from the phone, once. Throws when they cannot be read: nothing is written over them then. */
  async open(): Promise<void> {
    if (this.isOpen) return;
    this.opening ??= this.read()
      .catch((error: unknown) => {
        if (!this.isBroken) {
          this.isBroken = true;
          this.tell();
        }
        throw error;
      })
      .finally(() => {
        this.opening = null;
      });
    await this.opening;
  }
  private async read(): Promise<void> {
    const kept: unknown = JSON.parse((await this.storage.getItem(this.key)) ?? '[]');
    if (!Array.isArray(kept)) throw new Error('The numbers that were counted on this phone cannot be read.');
    this.entries = kept as CountEntry[];
    this.isOpen = true;
    this.isBroken = false;
    this.tell();
  }
  get isReady(): boolean {
    return this.isOpen;
  }

  /** What is there now, also before it is written. Nothing before `open`. */
  all(): readonly CountEntry[] {
    return this.entries;
  }
  get(of: CountOf): CountEntry | undefined {
    return this.entries.find((entry) => isOf(entry, of));
  }

  /** Changes what waits of one count, at once. Answers when it stands on the phone, and throws when there is no room: then it is there until the app is closed. */
  async change(of: CountOf, apply: (entry: CountEntry | undefined) => CountEntry | undefined): Promise<void> {
    if (!this.isOpen) await this.open();
    const before = this.get(of);
    const after = apply(before);
    if (after === before) return;
    const others = this.entries.filter((entry) => entry !== before);
    this.entries = after && !isEmptyEntry(after) ? [...others, after] : others;
    this.tell();
    await this.write();
  }

  private write(): Promise<void> {
    if (this.nextWrite) return this.nextWrite;
    const next = this.tail.then(async () => {
      this.nextWrite = null;
      const text = JSON.stringify(this.entries);
      if (sizeOf(text) > MOST_BYTES) throw new Error(TOO_MUCH_WORDS);
      await this.storage.setItem(this.key, text);
    });
    this.nextWrite = next;
    this.tail = next.then(this.changed).catch(() => undefined);
    return next;
  }
  /** What was entered until now stands on the phone. */
  written(): Promise<unknown> {
    return this.tail;
  }

  async rows(): Promise<WaitingRow[]> {
    await this.open();
    return this.entries.flatMap((entry) => entry.numbers.map((number) => asWaitingRow(entry, number)));
  }

  /** Takes what matches off the phone, as at a sign-out. What was only told goes with the last of a count. */
  async removeWhere(match: (row: WaitingRow) => boolean): Promise<void> {
    await this.open();
    const left = this.entries.flatMap((entry): CountEntry[] => {
      const numbers = entry.numbers.filter((number: KeptNumber) => !match(asWaitingRow(entry, number)));
      if (numbers.length === 0 && match(asWaitingRow(entry, null))) return [];
      return [{ ...entry, numbers }];
    });
    const many = (entries: readonly CountEntry[]) => entries.reduce((sum, { numbers }) => sum + numbers.length + 1, 0);
    if (many(left) === many(this.entries)) return;
    this.entries = left;
    this.tell();
    await this.write();
  }

  setStuck(isStuck: boolean): void {
    if (this.isStuck === isStuck) return;
    this.isStuck = isStuck;
    this.tell();
  }
}
