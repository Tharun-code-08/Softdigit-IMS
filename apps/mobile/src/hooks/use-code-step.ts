import { useRef, useState } from 'react';
import { useTicks } from '@/hooks/use-ticks';
import { describeError } from '@/lib/errors';
import { isOnline } from '@/lib/network';
import { codeProblem, lastWait, NO_WAITS, secondsLeft, sentJustNow, waitsAfter, type CodeChannel } from '@/lib/one-time-code';
import { isSignInRefusal } from '@/lib/two-step-rules';

const OFFLINE = 'You’re offline. This works only while connected.';
/** The server's words for it speak of a challenge. */
const SETUP_ENDED = 'This set-up took too long and has ended. Start again.';

export type CodeWork = 'sending' | 'checking';

/**
 * One step of two-step verification with a 6-digit code: what was typed, why it was refused, when the next code can be sent,
 * and what runs. `onSignInFirst`: this sign-in may not do it at all, in the server's words.
 */
export function useCodeStep(onSignInFirst: (words: string) => void) {
  const [code, setCode] = useState('');
  const [problem, setProblem] = useState('');
  const [waits, setWaits] = useState(NO_WAITS);
  const [busy, setBusy] = useState<CodeWork | null>(null);
  // The last digit and the button can both send it, before `busy` is drawn: a second try would count as a wrong one.
  const isBusy = useRef(false);
  useTicks(lastWait(waits));

  /** `channel`: the way a code was to be sent. */
  function fail(error: unknown, channel?: CodeChannel) {
    const { code: reason, message } = describeError(error);
    if (isSignInRefusal(reason)) {
      onSignInFirst(message);
      return;
    }
    const now = Date.now();
    // Nobody confirmed that it is them, so the typed code was not looked at and is still good.
    if (reason !== 'STEP_UP_REQUIRED') setCode('');
    setProblem(reason === 'TWO_STEP_ENDED' ? SETUP_ENDED : codeProblem(error, { now, waitUntil: null }).text);
    setWaits((before) => waitsAfter(before, error, now, channel));
  }

  async function run(what: CodeWork, work: () => Promise<void>, channel?: CodeChannel): Promise<void> {
    if (isBusy.current) return;
    if (!isOnline()) {
      setProblem(OFFLINE);
      return;
    }
    isBusy.current = true;
    setBusy(what);
    setProblem('');
    try {
      await work();
    } catch (error) {
      fail(error, channel);
    } finally {
      isBusy.current = false;
      setBusy(null);
    }
  }

  return {
    code,
    problem,
    busy,
    run,
    fail,
    type(next: string) {
      setCode(next);
      setProblem('');
    },
    /** A code is on its way, so what was typed belongs to an older one. */
    codeSent(channel: CodeChannel) {
      setCode('');
      setWaits((before) => ({ ...before, [channel]: sentJustNow(Date.now()) }));
    },
    /** Nothing typed and nothing said, for another way or another number. */
    clear() {
      setCode('');
      setProblem('');
    },
    wait: (channel: CodeChannel) => secondsLeft(waits[channel], Date.now()),
  };
}
export type CodeStep = ReturnType<typeof useCodeStep>;
