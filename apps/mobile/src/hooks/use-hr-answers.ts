import { useRef, useState } from 'react';
import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { NO_SIGNAL_WORDS, NotSentError } from '@/lib/errors';
import { outcomeOf, type Answered, type HrRequest } from '@/lib/hr/answer-request';
import { lineKey, type HrApproval } from '@/lib/hr/approval-line';
import { hrKeys } from '@/lib/hr/hr-keys';
import { manyAnswered, type LineAnswered } from '@/lib/hr/together';
import { inShop } from '@/lib/in-shop';
import { isOnline } from '@/lib/network';

export type HrSender = {
  /**
   * What the server said, or null when something about one of `about` is under way already. Throws when the server refused
   * all of it.
   */
  send: <T>(about: readonly string[], request: HrRequest) => Promise<{ data: T } | null>;
  /** The same around a request that `work` sends by itself, such as one that is answered with a file (lib/hr/fetch-file). */
  around: <T>(about: readonly string[], work: () => Promise<T>) => Promise<{ data: T } | null>;
  /** From the tap until the pages are read again: nothing else can be sent about it meanwhile. */
  isBusy: (about: string) => boolean;
  /** Anything at all is under way. */
  busy: boolean;
};

/** What changes with any answer: the days with their lists and numbers, leave, permission and the history. The first leave closes two settings. */
const CHANGED: readonly QueryKey[] = [hrKeys.attendance, hrKeys.leave, hrKeys.permission, hrKeys.histories, hrKeys.settings];

/**
 * Sends what HR changes on a page, one thing at a time for each line or day, and reads the pages again after each.
 * Not a mutation of React Query: that would keep names and reasons in its memory, which a closing door does not clear
 * (lib/hr/hr-data). Nothing is ever kept to be sent later. `changed`: what is read again after each of them (lib/hr/hr-keys).
 */
export function useHrSender(changed: readonly QueryKey[] = CHANGED): HrSender {
  const qc = useQueryClient();
  const underWay = useRef(new Set<string>());
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());

  async function around<T>(about: readonly string[], work: () => Promise<T>, { preview }: Pick<HrRequest, 'preview'> = {}): Promise<{ data: T } | null> {
    // Two quick taps come before anything is drawn again, so the state alone would let the second one through.
    if (about.some((one) => underWay.current.has(one))) return null;
    if (!isOnline()) throw new NotSentError(NO_SIGNAL_WORDS);
    about.forEach((one) => underWay.current.add(one));
    setBusy(new Set(underWay.current));
    const done = () => {
      about.forEach((one) => underWay.current.delete(one));
      setBusy(new Set(underWay.current));
    };
    try {
      return await work().then((data) => ({ data }));
    } finally {
      // Also after a refusal: then somebody else has often decided.
      if (preview) done();
      else void Promise.all(changed.map((queryKey) => qc.invalidateQueries({ queryKey }))).finally(done);
    }
  }

  const send = <T>(about: readonly string[], { method, path, body, params, preview, timeoutMs: timeout }: HrRequest) =>
    around<T>(about, async () => {
      // HR is about the whole company and names no shop on its pages. So the numbers of new people and the shop of an invitation come from the one
      // that the person belongs to, whichever they work in by now.
      const { data } = await api.request<unknown>({ url: path, method: method ?? 'POST', data: method === 'DELETE' ? body : body ?? {}, params, headers: inShop(null), ...(timeout ? { timeout } : {}) });
      return unwrapData<T>(data);
    }, { preview });

  return { send, around: (about, work) => around(about, work), isBusy: (about) => busy.has(about), busy: busy.size > 0 };
}

type LineId = Pick<HrApproval, 'kind' | 'id'>;
export type HrAnswers = {
  /** What came of it, or null when an answer to this line is under way already. Throws when the server refused all of it. */
  send: (line: LineId, request: HrRequest) => Promise<Answered | null>;
  /** The same for many lines at once: what became of each, in their order. */
  sendMany: (lines: readonly HrApproval[], request: HrRequest) => Promise<LineAnswered[] | null>;
  isBusy: (line: LineId) => boolean;
};

/** The answers to lines, by what sends them. A page that sends more than answers shares its sender with them. */
export const answersBy = ({ send, isBusy }: Pick<HrSender, 'send' | 'isBusy'>): HrAnswers => ({
  send: async (line, request) => {
    const sent = await send<unknown>([lineKey(line)], request);
    return sent && outcomeOf(request, sent.data);
  },
  sendMany: async (lines, request) => {
    const sent = await send<unknown>(lines.map(lineKey), request);
    return sent && manyAnswered(lines, sent.data);
  },
  isBusy: (line) => isBusy(lineKey(line)),
});

export const useHrAnswers = (): HrAnswers => answersBy(useHrSender());
