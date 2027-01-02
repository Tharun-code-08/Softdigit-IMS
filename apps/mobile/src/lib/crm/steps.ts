/**
 * What somebody did in the CRM, kept on the phone until the server has it: a call, a note, a follow-up, a task, a new lead.
 * Each has one key, its id, so sending it again never does it twice. It leaves the phone as soon as it is answered. A refused
 * one keeps what the server said, to be sent again or taken away.
 *
 * Like the queue of receipts and issues (lib/offline-queue), without their rules about settings and posting, and a step can
 * be added while another one is on its way. No native imports: tested in steps.test.ts. The app uses lib/crm/send-steps.
 */
import { describeError, NotSentError } from '@/lib/errors';
import { sendFate, type QueueStorage } from '@/lib/offline-queue';

export type StepKind = 'lead' | 'call' | 'note' | 'follow-up' | 'follow-up-change' | 'task' | 'task-change';

export type Step = {
  /** The key. */
  id: string;
  /** "person:company", read by lib/auth/sign-out-rules too: the person is the part before the colon. */
  owner: string;
  companyId: string;
  kind: StepKind;
  /** Who or what it is about, for the list of what is not sent yet. */
  about: string;
  leadId?: string;
  method: 'post' | 'patch';
  path: string;
  body: Record<string, unknown>;
  savedAt: number;
  state: 'pending' | 'conflict';
  /** What the server said. */
  error?: string;
  /** A send ended without an answer: the server may have it already. */
  unanswered?: boolean;
};
export type NewStep = Pick<Step, 'kind' | 'about' | 'leadId' | 'method' | 'path' | 'body'>;

/** What became of one step. Null: not known yet, it is sent again later. */
export type Ended = { answer: unknown } | { refused: unknown } | null;

const MOST = 200;
export const ownerOf = (userId: string, companyId: string) => `${userId}:${companyId}`;

export class StepQueue {
  private tail: Promise<unknown> = Promise.resolve();
  private running: Promise<unknown> = Promise.resolve();
  /** The steps somebody waits for at a form, with what became of them. */
  private readonly watched = new Map<string, Ended>();

  constructor(
    private readonly storage: QueueStorage,
    private readonly key: string,
    private readonly changed: () => void = () => undefined,
    /** Told of each step that was refused while nobody waited for it at a form. */
    private readonly refused: (row: Step) => void = () => undefined,
  ) {}

  async list(): Promise<Step[]> {
    const rows: unknown = JSON.parse((await this.storage.getItem(this.key)) ?? '[]');
    if (!Array.isArray(rows)) throw new Error('The list of what is not sent yet cannot be read.');
    return rows as Step[];
  }

  /** One change of the list at a time. Nothing is sent inside, so nobody waits for the network here. */
  private change(apply: (rows: Step[]) => Step[]): Promise<Step[]> {
    const next = this.tail.then(async () => {
      const before = await this.list();
      const after = apply(before);
      if (after !== before) {
        await this.storage.setItem(this.key, JSON.stringify(after));
        this.changed();
      }
      return after;
    });
    this.tail = next.catch(() => undefined);
    return next;
  }

  add(step: Step): Promise<unknown> {
    return this.change((rows) => {
      if (rows.some((row) => row.id === step.id)) return rows;
      if (rows.length >= MOST) throw new Error('Too much is waiting to be sent. Connect first.');
      return [...rows, step];
    });
  }

  private set(id: string, part: Partial<Step>): Promise<unknown> {
    return this.change((rows) => rows.map((row) => (row.id === id ? { ...row, ...part } : row)));
  }

  async removeWhere(match: (row: Step) => boolean): Promise<number> {
    let gone = 0;
    await this.change((rows) => {
      const kept = rows.filter((row) => !match(row));
      gone = rows.length - kept.length;
      return gone > 0 ? kept : rows;
    });
    return gone;
  }

  /** Puts a refused one back in line, under its key. */
  sendAgain(id: string): Promise<unknown> {
    return this.set(id, { state: 'pending', error: undefined });
  }

  /**
   * Sends what is `mine`, oldest first, each once in this round; how many were done. A refused one does not hold up the
   * others. Without a connection it stops at the first and keeps them all.
   */
  sync(mine: (row: Step) => boolean, send: (row: Step) => Promise<unknown>): Promise<number> {
    const round = this.running.then(async () => {
      const tried = new Set<string>();
      let done = 0;
      for (;;) {
        // Read anew each time: one can have been added or taken away meanwhile.
        const row = (await this.list()).find((one) => one.state === 'pending' && mine(one) && !tried.has(one.id));
        if (!row) return done;
        tried.add(row.id);
        // Written before it leaves, for an app that is closed while it is on its way.
        if (!row.unanswered) await this.set(row.id, { unanswered: true });
        try {
          const answer = await send(row);
          this.tell(row.id, { answer });
          await this.removeWhere((one) => one.id === row.id);
          done += 1;
        } catch (error) {
          const fate = sendFate(error);
          // It never left, and no send before it went without an answer.
          if (error instanceof NotSentError && !row.unanswered) await this.set(row.id, { unanswered: undefined });
          if (fate === 'stop') return done;
          if (fate === 'wait') continue;
          this.tell(row.id, { refused: error });
          await this.set(row.id, { state: 'conflict', error: describeError(error, 'Could not be sent.').message, unanswered: row.unanswered === true });
          if (!this.watched.has(row.id)) this.refused(row);
        }
      }
    });
    this.running = round.catch(() => undefined);
    return round;
  }

  private tell(id: string, ended: Ended): void {
    if (this.watched.has(id)) this.watched.set(id, ended);
  }

  /**
   * For a form: keeps the step, sends it and says what became of it. A refused one is not kept, as the form still has what
   * was typed, and its refusal is thrown.
   */
  async take(step: Step, mine: (row: Step) => boolean, send: ((row: Step) => Promise<unknown>) | null): Promise<{ sent: true; answer: unknown } | { sent: false }> {
    this.watched.set(step.id, null);
    try {
      await this.add(step);
      if (send) await this.sync(mine, send);
      const ended = this.watched.get(step.id) ?? null;
      if (!ended) return { sent: false };
      if ('answer' in ended) return { sent: true, answer: ended.answer };
      await this.removeWhere((row) => row.id === step.id);
      throw ended.refused;
    } finally {
      this.watched.delete(step.id);
    }
  }
}

const WORDS: Record<StepKind, string> = { lead: 'New lead', call: 'Call', note: 'Note', 'follow-up': 'Follow-up', 'follow-up-change': 'Follow-up', task: 'New task', 'task-change': 'Task' };
export const stepTitle = ({ kind, about }: Pick<Step, 'kind' | 'about'>) => `${WORDS[kind]}: ${about}`;

/** "2 things are not sent yet" */
export const unsentWords = (many: number) => (many === 1 ? '1 thing is not sent yet' : `${many} things are not sent yet`);
