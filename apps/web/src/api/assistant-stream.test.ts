import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AxiosError, AxiosHeaders } from 'axios';
import { readSse, SseParser, streamChatTurn, StreamTurnError } from './assistant-stream';

const mocks = vi.hoisted(() => ({ post: vi.fn(), askInChat: vi.fn() }));
vi.mock('@/api/client', () => ({ api: { post: mocks.post } }));
vi.mock('@/api/assistant', () => ({ assistantApi: { askInChat: mocks.askInChat } }));

/** A body that arrives in the given pieces (strings, or raw bytes to split a character). */
function body(...pieces: Array<string | Uint8Array>): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const piece of pieces) controller.enqueue(typeof piece === 'string' ? encoder.encode(piece) : piece);
      controller.close();
    },
  });
}
/** A body that sends the pieces and then breaks, as a dropped connection does. */
function brokenBody(...pieces: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    pull(controller) {
      const next = pieces.shift();
      if (next === undefined) controller.error(new TypeError('network error'));
      else controller.enqueue(encoder.encode(next));
    },
  });
}
const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
const input = { chatId: null, clientKey: '9b2f6f0e-1c3a-4e43-9a55-3f1c2b7d8e90', message: 'What is low?' };
const reply = { status: 'ok', chat: { id: 'c1', title: 'What is low?' }, turnId: input.clientKey, userMessage: null, message: null, draft: null };

async function collect(stream: ReadableStream<Uint8Array>) {
  const out: Array<{ event: string; data: string }> = [];
  for await (const e of readSse(stream)) out.push(e);
  return out;
}

describe('SseParser', () => {
  it('keeps a partial event until its blank line, skips comments and joins data lines', () => {
    const parser = new SseParser();
    expect(parser.push(': ping\n\nevent: delta\ndata: {"te')).toEqual([]);
    expect(parser.push('xt":"Hi"}\n\nevent: note\r\ndata: one\r\ndata: two\r\n\r\n')).toEqual([
      { event: 'delta', data: '{"text":"Hi"}' },
      { event: 'note', data: 'one\ntwo' },
    ]);
    expect(parser.push('data: last')).toEqual([]);
    expect(parser.end()).toEqual([{ event: 'message', data: 'last' }]);
  });
});

describe('readSse', () => {
  it('does not garble a character split between two chunks', async () => {
    const bytes = new TextEncoder().encode(sse('delta', { text: 'Total ₹1,200' }));
    const cut = bytes.indexOf(0xe2) + 1; // inside the three bytes of ₹
    const events = await collect(body(bytes.slice(0, cut), bytes.slice(cut)));
    expect(JSON.parse(events[0].data)).toEqual({ text: 'Total ₹1,200' });
  });
});

describe('streamChatTurn', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.askInChat.mockResolvedValue({ ...reply, status: 'ok-from-fallback' });
  });

  it('reports chat, status, text and reset as they arrive and resolves with the saved reply', async () => {
    mocks.post.mockResolvedValue({
      data: body(
        sse('chat', { chatId: 'c1', title: 'What is low?', turnId: input.clientKey, userMessageId: 'm1' }),
        sse('delta', { text: 'Let me check.' }),
        `${sse('reset', {})}${sse('status', { label: 'Looking for low stock…' })}: ping\n\n`,
        sse('delta', { text: 'Sugar is low.' }),
        sse('done', reply),
      ),
    });
    const seen: string[] = [];
    const result = await streamChatTurn(input, {
      onChat: (c) => seen.push(`chat:${c.chatId}`),
      onDelta: (t) => seen.push(`delta:${t}`),
      onStatus: (l) => seen.push(`status:${l}`),
      onReset: () => seen.push('reset'),
    });
    expect(seen).toEqual(['chat:c1', 'delta:Let me check.', 'reset', 'status:Looking for low stock…', 'delta:Sugar is low.']);
    expect(result).toEqual(reply);
    const [url, sent, config] = mocks.post.mock.calls[0];
    expect(url).toBe('/assistant/chats/stream');
    // The route the person is on goes with the question (jsdom starts at /).
    expect(sent).toEqual({ message: 'What is low?', clientKey: input.clientKey, page: '/' });
    expect(config).toMatchObject({ adapter: 'fetch', responseType: 'stream' });
    expect(mocks.askInChat).not.toHaveBeenCalled();
  });

  it('rejects with the server’s message on an error event, without asking again', async () => {
    mocks.post.mockResolvedValue({ data: body(sse('chat', { chatId: 'c1' }), sse('error', { message: 'The assistant could not answer. Try again.' })) });
    await expect(streamChatTurn(input, {})).rejects.toEqual(new StreamTurnError('The assistant could not answer. Try again.'));
    expect(mocks.askInChat).not.toHaveBeenCalled();
  });

  it('reads a refusal’s body as JSON, so its code can be checked', async () => {
    const response = {
      status: 409,
      statusText: 'Conflict',
      headers: new AxiosHeaders(),
      config: { headers: new AxiosHeaders() },
      data: body(JSON.stringify({ success: false, error: { code: 'TURN_IN_PROGRESS' } })),
    };
    mocks.post.mockRejectedValue(new AxiosError('Conflict', 'ERR_BAD_REQUEST', response.config, null, response));
    const err = await streamChatTurn(input, {}).catch((e: AxiosError) => e);
    expect((err as AxiosError).response?.data).toEqual({ success: false, error: { code: 'TURN_IN_PROGRESS' } });
    expect(mocks.askInChat).not.toHaveBeenCalled();
  });

  it('asks on the plain endpoint with the same key when the stream cannot be opened', async () => {
    mocks.post.mockRejectedValue(new AxiosError('Network Error', 'ERR_NETWORK'));
    await expect(streamChatTurn(input, {})).resolves.toMatchObject({ status: 'ok-from-fallback' });
    expect(mocks.askInChat).toHaveBeenCalledWith(input, undefined);
  });

  it('asks on the plain endpoint when nothing arrived, and not when the answer had started', async () => {
    mocks.post.mockResolvedValueOnce({ data: brokenBody() });
    await expect(streamChatTurn(input, {})).resolves.toMatchObject({ status: 'ok-from-fallback' });
    expect(mocks.askInChat).toHaveBeenCalledTimes(1);

    mocks.post.mockResolvedValueOnce({ data: brokenBody(sse('chat', { chatId: 'c1' }), sse('delta', { text: 'Sugar' })) });
    await expect(streamChatTurn(input, {})).rejects.toBeInstanceOf(StreamTurnError);
    // A stream that just ends before `done` is a lost answer too.
    mocks.post.mockResolvedValueOnce({ data: body(sse('chat', { chatId: 'c1' })) });
    await expect(streamChatTurn(input, {})).rejects.toThrow('The connection was lost');
    expect(mocks.askInChat).toHaveBeenCalledTimes(1);
  });

  it('does nothing more once stopped', async () => {
    const controller = new AbortController();
    controller.abort();
    mocks.post.mockRejectedValue(new AxiosError('canceled', 'ERR_CANCELED'));
    await expect(streamChatTurn(input, {}, controller.signal)).rejects.toBeInstanceOf(AxiosError);
    expect(mocks.askInChat).not.toHaveBeenCalled();
  });
});
