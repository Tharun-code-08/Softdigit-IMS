import { Injectable } from '@nestjs/common';

/** A turn being answered: what stops it, and the word that it is over. */
export type RunningTurn = { signal: AbortSignal; done: () => void };

type Running = { stop: AbortController; mayStop: boolean };

/**
 * The turns this process is answering now, by turn id, so that the person can stop one.
 *
 * It knows only its own process. Today one API process runs, and the workers of its queues run in it. With two, a stop can
 * arrive at the one that is not answering and then finds nothing, and a paper could be taken for one that nobody reads: both
 * would need a word between the processes first.
 */
@Injectable()
export class TurnStopService {
  private readonly running = new Map<string, Running>();

  /** Notes a turn for as long as it is answered: call `done` at the end, whatever the end was. `mayStop`: a paper is read to its end. */
  begin(turnId: string, { mayStop }: { mayStop: boolean }): RunningTurn {
    const mine: Running = { stop: new AbortController(), mayStop };
    this.running.set(turnId, mine);
    return {
      signal: mine.stop.signal,
      done: () => {
        if (this.running.get(turnId) === mine) this.running.delete(turnId);
      },
    };
  }

  isRunning(turnId: string): boolean {
    return this.running.has(turnId);
  }

  /** Stops the turn. False when it is not being answered here, or is not one to stop. */
  stop(turnId: string): boolean {
    const found = this.running.get(turnId);
    if (!found?.mayStop) return false;
    found.stop.abort();
    return true;
  }
}
