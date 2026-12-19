import { isAxiosError } from 'axios';
import { api } from '@/api/client';
import { assistantApi, type ChatTurnReply } from '@/api/assistant';
import { pageField } from '@/api/page-field';

/**
 * A question answered as it is written: `POST /assistant/chats/stream` sends server-sent events.
 *
 *   chat    { chatId, title, turnId, userMessageId }   the question was saved (first event)
 *   status  { label }                                   what the assistant is doing ("Looking for low stock…")
 *   delta   { text }                                    more of the reply
 *   reset   {}                                          throw away the text shown so far (a lookup is next)
 *   done    ChatTurnReply                               the saved reply; its text replaces what was shown
 *   error   { message }                                 the turn failed after the stream started
 *
 * The request goes through the app's axios client (with its fetch adapter, which can hand back the body as a stream),
 * so sign-in, the working shop, CSRF and the refresh on an expired session all apply as for any other request.
 */

export type SseEvent = { event: string; data: string };

/**
 * Splits server-sent event text into events. Network chunks split anywhere, so a partial event is kept until the
 * blank line that ends it arrives. Comment lines (`: ping`) are skipped; several `data:` lines join with newlines.
 */
export class SseParser {
  private pending = '';

  push(text: string): SseEvent[] {
    this.pending += text;
    const blocks = this.pending.split(/\r?\n\r?\n/);
    this.pending = blocks.pop() ?? '';
    return blocks.flatMap((block) => parseBlock(block));
  }

  /** The last event, when the stream ended without a blank line after it. */
  end(): SseEvent[] {
    const rest = this.pending;
    this.pending = '';
    return parseBlock(rest);
  }
}

function parseBlock(block: string): SseEvent[] {
  let event = 'message';
  const data: string[] = [];
  for (const line of block.split(/\r?\n/)) {
    if (!line || line.startsWith(':')) continue;
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    // One optional space after the colon is part of the framing, not the value.
    const value = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '');
    if (field === 'event') event = value;
    else if (field === 'data') data.push(value);
  }
  return data.length ? [{ event, data: data.join('\n') }] : [];
}

/** Reads a byte stream as events. Bytes are decoded as a stream, so a character split between chunks is not garbled. */
export async function* readSse(body: ReadableStream<Uint8Array>, onBytes?: (count: number) => void): AsyncGenerator<SseEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  const parser = new SseParser();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value?.length) onBytes?.(value.length);
      yield* parser.push(decoder.decode(value, { stream: true }));
    }
    yield* parser.push(decoder.decode());
    yield* parser.end();
  } finally {
    // Stopping early (an error event, Stop) lets the connection go.
    reader.cancel().catch(() => undefined);
  }
}

export type StreamedChat = { chatId: string; title: string; turnId: string; userMessageId: string | null };
export type StreamHandlers = {
  onChat?: (chat: StreamedChat) => void;
  onDelta?: (text: string) => void;
  onStatus?: (label: string) => void;
  onReset?: () => void;
};

/** The turn failed after the stream had started (an `error` event, or the connection dropped mid-answer). */
export class StreamTurnError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StreamTurnError';
  }
}

const LOST = 'The connection was lost before the answer finished. Try again to see it.';
/** Server pings every 15 s; two missed pings mean the link is quietly gone (a proxy can drop a half-open connection without telling us). */
const IDLE_TIMEOUT_MS = 60_000;
const IDLE_LOST = 'The assistant stopped responding. The link to the server went quiet — try again to continue.';

const isStream = (value: unknown): value is ReadableStream<Uint8Array> =>
  typeof ReadableStream !== 'undefined' && value instanceof ReadableStream;

/** An error reply arrives as a stream too: read it as JSON so callers see `{ error: { code } }` as from any request. */
async function readErrorBody(err: unknown): Promise<void> {
  if (!isAxiosError(err) || !err.response || !isStream(err.response.data)) return;
  let text = '';
  for await (const chunk of readText(err.response.data)) text += chunk;
  try {
    err.response.data = JSON.parse(text);
  } catch {
    err.response.data = text;
  }
}

async function* readText(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    yield decoder.decode(value, { stream: true });
  }
  yield decoder.decode();
}

function parse<T>(data: string): T | null {
  try {
    return JSON.parse(data) as T;
  } catch {
    return null;
  }
}

/**
 * Asks a question and reports the reply as it arrives; resolves with the saved reply.
 *
 * Refusals (bad input, a chat that is not yours, a question already being answered) come back before the stream starts
 * and reject as ordinary axios errors. If the stream cannot be used at all (no answer, a browser or proxy that will not
 * stream) and nothing arrived yet, the question is sent to the plain endpoint with the same `clientKey`: the server
 * either answers it or returns the answer it already saved, so it is never asked twice.
 */
export async function streamChatTurn(
  input: { chatId: string | null; clientKey: string; message: string },
  handlers: StreamHandlers,
  signal?: AbortSignal,
): Promise<ChatTurnReply> {
  const fallback = () => assistantApi.askInChat(input, signal);
  // What stops the request: the caller (Stop), or this turn's own watchdog when the link goes
  // quietly dead and nothing — not even a ping — arrives for a whole minute.
  const stop = new AbortController();
  const passThrough = () => stop.abort();
  signal?.addEventListener('abort', passThrough);
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let idleFired = false;
  const armIdle = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      idleFired = true;
      stop.abort();
    }, IDLE_TIMEOUT_MS);
  };
  let body: ReadableStream<Uint8Array>;
  try {
    const res = await api.post<unknown>(
      '/assistant/chats/stream',
      { message: input.message, clientKey: input.clientKey, ...(input.chatId ? { chatId: input.chatId } : {}), ...pageField() },
      { adapter: 'fetch', responseType: 'stream', headers: { Accept: 'text/event-stream' }, signal: stop.signal },
    );
    if (!isStream(res.data)) return await fallback();
    body = res.data;
  } catch (err) {
    if (signal?.aborted) throw err;
    if (idleFired) throw new StreamTurnError(IDLE_LOST);
    if (isAxiosError(err) && err.response) {
      await readErrorBody(err);
      throw err;
    }
    // No reply at all: the network, or a client that cannot stream.
    return fallback();
  }

  let started = false;
  try {
    armIdle();
    for await (const { event, data } of readSse(body, () => armIdle())) {
      started = true;
      if (event === 'chat') {
        const chat = parse<StreamedChat>(data);
        if (chat) handlers.onChat?.(chat);
      } else if (event === 'delta') {
        const text = parse<{ text?: string }>(data)?.text;
        if (text) handlers.onDelta?.(text);
      } else if (event === 'status') {
        const label = parse<{ label?: string }>(data)?.label;
        if (label) handlers.onStatus?.(label);
      } else if (event === 'reset') {
        handlers.onReset?.();
      } else if (event === 'done') {
        const reply = parse<ChatTurnReply>(data);
        if (!reply) throw new StreamTurnError(LOST);
        return reply;
      } else if (event === 'error') {
        throw new StreamTurnError(parse<{ message?: string }>(data)?.message ?? 'The assistant could not answer. Try again.');
      }
    }
  } catch (err) {
    if (signal?.aborted || err instanceof StreamTurnError) throw err;
    if (idleFired) throw new StreamTurnError(IDLE_LOST);
    if (!started) return fallback();
    throw new StreamTurnError(LOST);
  } finally {
    clearTimeout(idleTimer);
    signal?.removeEventListener('abort', passThrough);
  }
  if (!started) return fallback();
  throw new StreamTurnError(LOST);
}
