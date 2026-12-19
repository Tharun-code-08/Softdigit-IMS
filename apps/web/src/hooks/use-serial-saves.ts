import { useEffect, useRef } from 'react';

const PAUSE_MS = 500;

type Send = (itemId: string, serialNumbers: string[]) => Promise<unknown>;

/**
 * Serials save on their own a moment after typing stops, one at a time per line and in order. Submit and Post (and
 * leaving the screen) send any still waiting first. A save lost on the way (no answer, or a server error) waits to be
 * tried again; one the server refused is dropped.
 */
export function useSerialSaves(send: Send, onError: (error: unknown) => void) {
  const sendRef = useRef(send);
  sendRef.current = send;
  const errorRef = useRef(onError);
  errorRef.current = onError;
  const queue = useRef<ReturnType<typeof createQueue> | null>(null);
  queue.current ??= createQueue(sendRef, errorRef);
  useEffect(() => () => void queue.current!.flush(), []);
  return queue.current;
}

export type SerialSaves = ReturnType<typeof createQueue>;

function createQueue(send: { current: Send }, onError: { current: (error: unknown) => void }) {
  const latest = new Map<string, string[]>();
  const waiting = new Map<string, string[]>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const inFlight = new Map<string, Promise<boolean>>();
  const version = new Map<string, number>();

  function save(itemId: string): Promise<boolean> {
    clearTimeout(timers.get(itemId));
    const serials = waiting.get(itemId);
    if (!serials) return inFlight.get(itemId) ?? Promise.resolve(true);
    waiting.delete(itemId);
    const mine = (version.get(itemId) ?? 0) + 1;
    version.set(itemId, mine);
    // A newer save waits for the one before it, so an older one never lands last.
    const run = (inFlight.get(itemId) ?? Promise.resolve(true))
      .then(() => send.current(itemId, serials))
      .then(
        () => true,
        (error: unknown) => {
          if (version.get(itemId) !== mine) return true;
          const status = (error as { response?: { status?: number } })?.response?.status;
          if (status && status < 500) latest.delete(itemId);
          else if (!waiting.has(itemId)) waiting.set(itemId, serials);
          onError.current(error);
          return false;
        },
      );
    inFlight.set(itemId, run);
    void run.then(() => {
      if (inFlight.get(itemId) === run) inFlight.delete(itemId);
    });
    return run;
  }

  return {
    /** What was last chosen for a line, when the server may not have it yet. */
    latest: (itemId: string) => latest.get(itemId),
    change(itemId: string, serials: string[]) {
      latest.set(itemId, serials);
      waiting.set(itemId, serials);
      clearTimeout(timers.get(itemId));
      timers.set(itemId, setTimeout(() => void save(itemId), PAUSE_MS));
    },
    /** False when something could not be saved. */
    async flush() {
      const results = await Promise.all([...new Set([...waiting.keys(), ...inFlight.keys()])].map(save));
      return results.every(Boolean);
    },
  };
}
