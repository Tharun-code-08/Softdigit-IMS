import { useRef, useState } from 'react';
import { requestKeyFor, type RequestKey } from '@/lib/request-key';
import { Banner, Button } from '../../ui/basics';
import { lostAfter } from './unanswered';

/** What is asked before something else is sent while nobody knows what became of the last try. */
type Question = { title: string; message: string; yes: string };
export const ANOTHER_ONE: Question = { title: 'Record this as well?', message: 'Your last try got no answer, and may have been stored. Then both count.', yes: 'Record it as well' };
export const ANOTHER_RUN: Question = { title: 'Start this run as well?', message: 'Your last try got no answer, so that run may be there already. Look in the list of runs first, or there can be two.', yes: 'Start it as well' };

/**
 * For a window that adds something each time, such as money or a run. The same content again goes with the same key, so that a lost answer adds
 * nothing twice. Another content has another key, so after a lost answer the person is asked first. `content`: what would be sent now, without the key.
 * `clear`: takes what the window said about the last press off the screen, so that the question stands alone.
 */
export function useTries(content: object, { title, message, yes }: Question, clear: () => void) {
  const payload = JSON.stringify(content);
  const sent = useRef<RequestKey | null>(null);
  /** What was sent and got no answer. */
  const [lost, setLost] = useState<readonly string[]>([]);
  const isAnother = lost.length > 0 && !lost.includes(payload);
  /** About which content. Once something is changed it is about something else, and is asked again. */
  const [asked, setAsked] = useState('');
  const agreed = useRef('');
  const isAsking = isAnother && asked === payload;
  return {
    /** The button of the window waits for the one in the question. */
    isAsking,
    /** `submit`: that of the window. */
    question: (submit: () => unknown) => isAsking && (
      <Banner tone="warning" title={title} message={message} action={<Button look="secondary" size="small" onClick={() => { agreed.current = payload; setAsked(''); submit(); }}>{yes}</Button>} />
    ),
    /** `wrong`: what the window has against the content, which comes before the question. `send` answers the refusal, when there was one. */
    send: async (wrong: object, send: (key: string) => Promise<unknown>): Promise<unknown> => {
      if (isAnother && agreed.current !== payload && Object.keys(wrong).length === 0) {
        clear();
        setAsked(payload);
        return undefined;
      }
      sent.current = requestKeyFor(sent.current, content);
      const error = await send(sent.current.key);
      if (error) setLost((now) => lostAfter(now, payload, error));
      return error;
    },
  };
}
