/**
 * Papers that were photographed for Ask AI, kept on the phone until the server has read them: a row for each in the phone's store, and its
 * pages as files beside it (lib/paper-files). Each has one key, so sending it again never has it read or charged twice.
 *
 * A paper `waiting` is not sent yet. One that is `reading` has arrived, and one that `failed` was not read: the chat shows both, and their pages
 * stay only to be sent once more. A `refused` one keeps what the server said. No native imports: tested in paper-box.test.ts. The app uses
 * lib/send-papers.
 */
import type { ChatOutcome } from '@/lib/assistant';
import type { LocalPhoto } from '@/lib/chat-photos';
import type { QueueStorage } from '@/lib/offline-queue';
import type { WaitingRow } from '@/lib/waiting-rules';

/** `name`: of the file in the folder of the paper, and what it is sent under. */
export type PaperPage = { name: string; type: string; size: number };
export type PaperState = 'waiting' | 'reading' | 'failed' | 'refused';

export type Paper = {
  /** The key it is sent with, and the name of its folder. */
  key: string;
  /** "person:company". The person is the part before the colon. */
  owner: string;
  companyId: string;
  /** The shop the person worked in when it was photographed. Null: their own. */
  shopId: string | null;
  /** The chat it goes to, and then the one it is in. Null: a new one. */
  chatId: string | null;
  note: string;
  /** The page of the app it is about (`questionPage` in lib/ask-ai). */
  page?: string;
  pages: PaperPage[];
  takenAt: number;
  state: PaperState;
  /** A send ended without an answer: the server may have it already. */
  unanswered?: boolean;
  /** The person wants it sent although it is a day old. */
  isWanted?: boolean;
  /** Since when the chat has asked whether it is still needed, or has said why it was refused, as the app started. */
  askedSince?: number;
  /** The draft that it may take the place of, as the person has said. No other one. */
  over?: string;
  /** It was not read before, and the person has it sent once more: what the server still says of the first time does not count, once. */
  isAgain?: boolean;
  /** How often the server was in trouble when it was sent. */
  tries?: number;
  turnId?: string;
  /** Since when it is being read, as far as the phone knows. */
  readingSince?: number;
  /** Why it was refused. */
  problem?: string;
};

const HOUR = 60 * 60_000;
/** Older than this it does not go by itself: what is on it may have been typed in meanwhile. */
const OLD_MS = 24 * HOUR;
const GONE_MS = 7 * 24 * HOUR;
/** The server takes a turn that waits longer than this for dead. */
export const LONGEST_READING_MS = 10 * 60_000;
const MOST = 20;

export const ownerOf = (userId: string, companyId: string): string => `${userId}:${companyId}`;
export const personOf = ({ owner }: Pick<Paper, 'owner'>): string => owner.split(':')[0];

/** Not with the server yet, as far as the phone knows. */
export const isUnsent = ({ state }: Pick<Paper, 'state'>): boolean => state === 'waiting' || state === 'refused';
export const isOld = ({ takenAt, isWanted }: Pick<Paper, 'takenAt' | 'isWanted'>, now: number): boolean => isWanted !== true && now - takenAt >= OLD_MS;
/** While one is read no other one is sent: its draft would take the place of the one that comes of the first. */
export const isBeingRead = ({ state, readingSince = 0 }: Pick<Paper, 'state' | 'readingSince'>, now: number): boolean => state === 'reading' && now - readingSince < LONGEST_READING_MS;
/** It does not go by itself any more: the person has to say what becomes of it. */
const isLeftToThem = (paper: Paper, now: number): boolean => (paper.state === 'refused' ? now - paper.takenAt >= OLD_MS : paper.state === 'waiting' && isOld(paper, now));
/** A week old. One that the server does not have goes only when they could see that for a day: nothing is lost without a word. */
function isGone(paper: Paper, now: number): boolean {
  if (now - paper.takenAt < GONE_MS) return false;
  if (!isUnsent(paper)) return !isBeingRead(paper, now);
  return paper.askedSince !== undefined && now - paper.askedSince >= OLD_MS;
}
/** What only the server can tell. */
export const isToLookUp = ({ state, unanswered }: Pick<Paper, 'state' | 'unanswered'>): boolean => state === 'reading' || (state === 'waiting' && unanswered === true);

/** As the list of all that waits on the phone counts it. What the server has is finished there, so that a sign-out takes its pages away. */
export const asWaitingRow = ({ owner, companyId, state, unanswered }: Paper): WaitingRow => ({
  owner,
  companyId,
  state: state === 'waiting' ? 'pending' : state === 'refused' ? 'conflict' : 'done',
  ...(unanswered ? { unanswered } : {}),
});

/** What a turn that stands like this means for its paper. */
export const afterTurn = (outcome: ChatOutcome): 'reading' | 'failed' | 'over' => (outcome === 'pending' ? 'reading' : outcome === 'failed' ? 'failed' : 'over');

/** The one to send next: the oldest that waits. `draftId`: the draft that waits for the person now, which a paper replaces only with their word. */
export function nextPaper(papers: readonly Paper[], { now, draftId, tried }: { now: number; draftId: string | null; tried: ReadonlySet<string> }): Paper | null {
  const ready = papers.filter((paper) => paper.state === 'waiting' && !tried.has(paper.key) && !isOld(paper, now) && (draftId === null || paper.over === draftId));
  return ready.sort((one, other) => one.takenAt - other.takenAt)[0] ?? null;
}

/** Why no paper can be read now: switched off, the plan has ended, or the allowance is used up. */
export type PaperHold = 'off' | 'ended' | 'allowance';
export const holdOf = ({ isOff, hasEnded, isUsedUp }: { isOff: boolean; hasEnded: boolean; isUsedUp: boolean }): PaperHold | null => (isOff ? 'off' : hasEnded ? 'ended' : isUsedUp ? 'allowance' : null);

/** What is said of a paper outside of its chat. `next`: another one is read first. */
export type PaperStand = 'sending' | 'reading' | 'failed' | 'refused' | 'old' | PaperHold | 'draft' | 'next' | 'waiting';
export function standOf(paper: Paper, { now, isSending, hold, draftId, isAnotherRead }: { now: number; isSending: boolean; hold: PaperHold | null; draftId: string | null; isAnotherRead: boolean }): PaperStand {
  if (isSending) return 'sending';
  if (paper.state !== 'waiting') return paper.state;
  if (isOld(paper, now)) return 'old';
  if (hold) return hold;
  if (isAnotherRead) return 'next';
  return draftId !== null && paper.over !== draftId ? 'draft' : 'waiting';
}

/** The pages on the phone's disk (lib/paper-files). Only `keep` throws. */
export type PaperFiles = {
  /** Copies the pages into the folder of the paper. */
  keep(key: string, photos: readonly LocalPhoto[]): Promise<PaperPage[]>;
  remove(key: string): void;
  /** The keys that have a folder. */
  folders(): string[];
};

/** One change at a time. Nothing is sent inside, so nobody waits for the network here. */
export class PaperBox {
  private tail: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly storage: QueueStorage,
    private readonly key: string,
    private readonly files: PaperFiles,
    private readonly changed: () => void = () => undefined,
  ) {}

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.tail.then(work, work);
    this.tail = next.catch(() => undefined);
    return next;
  }

  async list(): Promise<Paper[]> {
    const rows: unknown = JSON.parse((await this.storage.getItem(this.key)) ?? '[]');
    if (!Array.isArray(rows)) throw new Error('The list of papers cannot be read.');
    return rows as Paper[];
  }

  private async write(rows: readonly Paper[]): Promise<void> {
    await this.storage.setItem(this.key, JSON.stringify(rows));
    this.changed();
  }

  /** The pages first, so that a row never stands without them. */
  add(paper: Omit<Paper, 'pages'>, photos: readonly LocalPhoto[]): Promise<void> {
    return this.serial(async () => {
      const rows = await this.list();
      if (rows.some(({ key }) => key === paper.key)) return;
      if (rows.filter((row) => row.owner === paper.owner && isUnsent(row)).length >= MOST) throw new Error('Too many papers wait on this phone. Send or delete some first.');
      try {
        const pages = await this.files.keep(paper.key, photos);
        await this.write([...rows, { ...paper, pages }]);
      } catch (error) {
        this.files.remove(paper.key);
        throw error;
      }
    });
  }

  /** Changes the paper, if it is still there. */
  set(key: string, part: Partial<Omit<Paper, 'key' | 'owner' | 'pages'>>): Promise<void> {
    return this.serial(async () => {
      const rows = await this.list();
      if (rows.some((row) => row.key === key)) await this.write(rows.map((row) => (row.key === key ? { ...row, ...part } : row)));
    });
  }

  async find(key: string): Promise<Paper | null> {
    return (await this.list()).find((row) => row.key === key) ?? null;
  }

  /** The rows first: a folder without one goes at the next start. */
  removeWhere(match: (paper: Paper) => boolean): Promise<void> {
    return this.serial(async () => {
      const rows = await this.list();
      const gone = rows.filter(match);
      if (gone.length === 0) return;
      await this.write(rows.filter((row) => !gone.includes(row)));
      gone.forEach(({ key }) => this.files.remove(key));
    });
  }

  remove(key: string): Promise<void> {
    return this.removeWhere((paper) => paper.key === key);
  }

  /** As the app starts: what is a week old goes, and so do pages that no row knows. Nothing when the list cannot be read. `owner`: whose chat is open, and asks about theirs. */
  async tidy(now: number, owner: string | null): Promise<void> {
    await this.removeWhere((paper) => isGone(paper, now));
    await this.serial(async () => {
      const rows = await this.list();
      const isAskedNow = (paper: Paper) => paper.owner === owner && paper.askedSince === undefined && isLeftToThem(paper, now);
      if (rows.some(isAskedNow)) await this.write(rows.map((paper) => (isAskedNow(paper) ? { ...paper, askedSince: now } : paper)));
      const known = new Set(rows.map(({ key }) => key));
      this.files.folders().filter((key) => !known.has(key)).forEach((key) => this.files.remove(key));
    });
  }
}
