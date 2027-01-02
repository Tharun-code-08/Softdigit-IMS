import type { OnItsWay } from '@/lib/comments';
import type { PickedFile } from '@/lib/files/pick-file';

/**
 * The files that were picked for comments and have not arrived, each under its key. They stand only in the memory: nothing of them is there once the app
 * was closed, as business papers are not to lie on a phone that several people use. A page can be left meanwhile: its files go on, one at a time. Tested
 * in comment-outbox.test.ts.
 */
/** `gone`: nobody waits for it any more, as it was deleted. `lost`: the phone does not have the file any more. */
export type UploadEnd = { end: 'ready' } | { end: 'gone' } | { end: 'lost' } | { end: 'failed'; problem: string };
type Upload = (key: string, file: PickedFile) => Promise<UploadEnd>;
type Job = { place: string; key: string; upload: Upload; settle: (isOver: boolean) => void };

type Progress = { position: number; total: number };
const NONE: Progress = { position: 0, total: 0 };

export type OutboxState = {
  held: ReadonlyMap<string, PickedFile>;
  uploads: ReadonlyMap<string, OnItsWay>;
  /** Of each record with files on their way: which one goes now, and how many there are. */
  progress: ReadonlyMap<string, Progress>;
};
const EMPTY: OutboxState = { held: new Map(), uploads: new Map(), progress: new Map() };

const isOnItsWay = (upload: OnItsWay | undefined): boolean => upload?.state === 'waiting' || upload?.state === 'sending';
function put<T>(map: ReadonlyMap<string, T>, entries: readonly (readonly [string, T])[], gone: readonly string[] = []): ReadonlyMap<string, T> {
  const next = new Map(map);
  for (const key of gone) next.delete(key);
  for (const [key, value] of entries) next.set(key, value);
  return next;
}

export class CommentOutbox {
  private state = EMPTY;
  private jobs: Job[] = [];
  private isRunning = false;
  /** Counts up when it is emptied: what was on its way then is of no interest any more. */
  private round = 0;
  private listeners = new Set<() => void>();

  /** `drop`: takes the app's own copy of a file off the phone. */
  constructor(private drop: (file: PickedFile) => void) {}

  getState = (): OutboxState => this.state;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  isHeld = (key: string): boolean => this.state.held.has(key);
  /** No file is on its way, nor held for a comment that is still written. */
  isEmpty = (): boolean => this.state.held.size === 0;

  private set(more: Partial<OutboxState>): void {
    this.state = { ...this.state, ...more };
    this.listeners.forEach((listener) => listener());
  }

  hold(key: string, file: PickedFile): void {
    const before = this.state.held.get(key);
    if (before && before.uri !== file.uri) this.drop(before);
    this.set({ held: put(this.state.held, [[key, file]]) });
  }

  /** They have arrived, or nobody wants to send them any more. */
  letGo(keys: readonly string[]): void {
    for (const key of keys) {
      const file = this.state.held.get(key);
      if (file) this.drop(file);
    }
    this.set({ held: put(this.state.held, [], keys), uploads: put(this.state.uploads, [], keys) });
  }

  /** Sends the files with these keys, after those that wait already, and answers how many of them have not arrived. One that is on its way is not sent twice. */
  async send(place: string, keys: readonly string[], upload: Upload): Promise<number> {
    const fresh = [...new Set(keys)].filter((key) => this.isHeld(key) && !isOnItsWay(this.state.uploads.get(key)));
    if (fresh.length === 0) return 0;
    const { position, total } = this.state.progress.get(place) ?? NONE;
    this.set({
      uploads: put<OnItsWay>(this.state.uploads, fresh.map((key) => [key, { state: 'waiting', problem: null }] as const)),
      progress: put(this.state.progress, [[place, { position, total: total + fresh.length }]]),
    });
    const ends = fresh.map((key) => new Promise<boolean>((settle) => {
      this.jobs.push({ place, key, upload, settle });
    }));
    void this.run();
    return (await Promise.all(ends)).filter((isOver) => !isOver).length;
  }

  private async run(): Promise<void> {
    if (this.isRunning) return;
    this.isRunning = true;
    while (this.jobs.length > 0) {
      const job = this.jobs.shift();
      if (job) await this.take(job);
    }
    this.isRunning = false;
  }

  private async take({ place, key, upload, settle }: Job): Promise<void> {
    const { round } = this;
    const { position, total } = this.state.progress.get(place) ?? NONE;
    this.set({ progress: put(this.state.progress, [[place, { position: position + 1, total }]]) });
    const file = this.state.held.get(key);
    let end: UploadEnd = { end: 'gone' };
    if (file) {
      this.set({ uploads: put<OnItsWay>(this.state.uploads, [[key, { state: 'sending', problem: null }]]) });
      end = await upload(key, file).catch((): UploadEnd => ({ end: 'failed', problem: 'Could not upload the file.' }));
    }
    if (round === this.round) {
      if (end.end === 'failed') this.set({ uploads: put<OnItsWay>(this.state.uploads, [[key, { state: 'failed', problem: end.problem }]]) });
      else this.letGo([key]);
      if (!this.jobs.some((other) => other.place === place)) this.set({ progress: put(this.state.progress, [], [place]) });
    }
    settle(round !== this.round || end.end === 'ready' || end.end === 'gone');
  }

  /** Somebody else is here now, or the same person in another company: nothing of this is theirs. */
  clear(): void {
    this.round += 1;
    const left = this.jobs;
    this.jobs = [];
    for (const { settle } of left) settle(true);
    for (const file of this.state.held.values()) this.drop(file);
    this.set(EMPTY);
  }
}
