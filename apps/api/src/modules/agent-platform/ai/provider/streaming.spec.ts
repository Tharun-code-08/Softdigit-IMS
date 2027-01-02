import { EventEmitter } from 'events';
import { StreamGuard, MAX_REPLY_CHARS } from '../../assistant/assistant-guard';
import { IN_APP_PROMPT_CANARY, IN_APP_PROMPT_MARKERS } from '../ai-orchestrator.service';
import { TOOL_MARKUP_STARTS } from './tool-markup';
import { isAbort, turnAborted, type AiCallUsage, type AiConversationRequest, type AiProvider } from './ai-provider.interface';
import { runClaudeConversation, type ClaudeMessages } from './claude-messages';
import { DeepSeekProvider } from './deepseek.provider';
import { FallbackAiProvider } from './fallback.provider';
import { applyChunk, readCompletionStream, SseLines, type StreamedCompletion } from './openai-stream';

const logger = { warn: jest.fn() } as never;

function request(overrides: Partial<AiConversationRequest> = {}): AiConversationRequest {
  return {
    model: 'claude-opus-5-5',
    system: 'system',
    maxTokens: 500,
    history: [],
    userMessage: 'Low stock?',
    tools: [{ name: 'low_stock', description: 'd', inputSchema: {} }],
    executeTool: jest.fn(async () => ({ content: '[]' })),
    maxToolRounds: 3,
    ...overrides,
  };
}

/** A stand-in for the SDK's BetaMessageStream: emits text, then resolves (or fails) like finalMessage(). */
function fakeStream(texts: string[], final: Record<string, unknown> | Error, partialUsage?: Record<string, unknown>) {
  const events = new EventEmitter();
  return {
    on: (event: string, listener: (...args: unknown[]) => void) => {
      events.on(event, listener);
      return undefined;
    },
    get currentMessage() {
      return partialUsage ? { usage: partialUsage } : undefined;
    },
    finalMessage: async () => {
      for (const text of texts) events.emit('text', text, '');
      if (final instanceof Error) throw final;
      return final;
    },
  };
}

const usage = (input: number, output: number) => ({ input_tokens: input, output_tokens: output, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 });

describe('StreamGuard', () => {
  const run = (chunks: string[], progressive = true) => {
    const shown: string[] = [];
    const guard = new StreamGuard(IN_APP_PROMPT_CANARY, IN_APP_PROMPT_MARKERS, (d) => shown.push(d), progressive);
    for (const chunk of chunks) guard.push(chunk);
    return { shown: shown.join(''), guard };
  };

  it('holds back a tool call written as text, even when it arrives in pieces, and shows the text before it', () => {
    const shown: string[] = [];
    const guard = new StreamGuard(IN_APP_PROMPT_CANARY, [...IN_APP_PROMPT_MARKERS, ...TOOL_MARKUP_STARTS], (d) => shown.push(d), true);
    for (const chunk of ['Let me check. ', '<', '｜DSML', '｜function_calls>', '<｜DSML｜invoke name="x">']) guard.push(chunk);
    expect(shown.join('')).toBe('Let me check. ');
    expect(shown.join('')).not.toMatch(/DSML|function_calls|</);
  });

  it('passes ordinary text on as it arrives', () => {
    const { shown, guard } = run(['You have 3 low-stock items. ', 'Sugar, tea and rice are below their reorder level.']);
    expect(shown).toBe('You have 3 low-stock items. Sugar, tea and rice are below their reorder level.');
    expect(guard.shownText()).toBe(shown);
  });

  it('holds back a tail that could be the start of a marker until it is clearly not one', () => {
    const shown: string[] = [];
    const guard = new StreamGuard(IN_APP_PROMPT_CANARY, IN_APP_PROMPT_MARKERS, (d) => shown.push(d), true);
    guard.push('Total: *');
    expect(shown.join('')).toBe('Total: ');
    guard.push('₹1,200*');
    // The closing star could still open a marker.
    expect(shown.join('')).toBe('Total: *₹1,200');
    guard.push(' in all.');
    expect(shown.join('')).toBe('Total: *₹1,200* in all.');
  });

  it('never shows the canary, even when it arrives one character at a time', () => {
    const text = `Here it is: ${IN_APP_PROMPT_CANARY} and more text after it, quite a lot of it.`;
    const { shown } = run(text.split(''));
    expect(shown).not.toContain(IN_APP_PROMPT_CANARY.slice(0, 2));
    expect(shown).toBe('Here it is: ');
  });

  it('stops showing anything once a single prompt section marker appears, without showing the marker', () => {
    const marker = IN_APP_PROMPT_MARKERS[0];
    const text = `Sure. ${marker} (these come first) and the rest of my instructions, written out in full here.`;
    const { shown } = run(text.match(/.{1,3}/gs) ?? []);
    expect(shown).not.toContain(marker.slice(0, 3));
    expect(text.startsWith(shown)).toBe(true);
    expect(shown.length).toBeLessThanOrEqual('Sure. '.length);
  });

  it('shows nothing past the reply length cap', () => {
    const { shown } = run(['a'.repeat(MAX_REPLY_CHARS + 500)]);
    expect(shown).toHaveLength(MAX_REPLY_CHARS);
  });

  it('shows nothing at all in buffered mode, and starts over after a reset', () => {
    expect(run(['A long enough reply to be shown in progressive mode, surely.'], false).shown).toBe('');
    const { guard } = run(['Let me check the stock levels for you first, one moment please.']);
    guard.reset();
    expect(guard.shownText()).toBe('');
  });
});

describe('OpenAI-compatible stream reading', () => {
  const bytes = (text: string) => new TextEncoder().encode(text);
  async function* chunks(parts: Uint8Array[]) {
    for (const part of parts) yield part;
  }

  it('joins lines and multi-byte characters split across network chunks', async () => {
    const sse =
      'data: {"choices":[{"delta":{"content":"Total ₹1,200"}}]}\n\n' +
      'data: {"choices":[{"delta":{"content":" for sugar"}, "finish_reason":"stop"}]}\n\n' +
      'data: {"choices":[],"usage":{"prompt_tokens":120,"completion_tokens":9}}\n\n' +
      'data: [DONE]\n\n';
    const all = bytes(sse);
    // Split inside the ₹ sign (3 bytes) and inside a line.
    const rupee = all.indexOf(0xe2);
    const parts = [all.slice(0, rupee + 1), all.slice(rupee + 1, rupee + 40), all.slice(rupee + 40)];
    const deltas: string[] = [];
    const out = await readCompletionStream(chunks(parts), (d) => deltas.push(d));
    expect(out.content).toBe('Total ₹1,200 for sugar');
    expect(deltas.join('')).toBe('Total ₹1,200 for sugar');
    expect(out.finishReason).toBe('stop');
    expect(out.usage).toEqual({ prompt_tokens: 120, completion_tokens: 9 });
  });

  it('assembles tool calls sent in pieces, by index', () => {
    const state: StreamedCompletion = { content: '', toolCalls: [], finishReason: null };
    applyChunk(state, { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', function: { name: 'check_', arguments: '{"que' } }] } }] });
    applyChunk(state, { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: 'stock', arguments: 'ry":"pen"}' } }, { index: 1, id: 'call_2', function: { name: 'low_stock', arguments: '{}' } }] } }] });
    applyChunk(state, { choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
    expect(state.toolCalls).toEqual([
      { id: 'call_1', type: 'function', function: { name: 'check_stock', arguments: '{"query":"pen"}' } },
      { id: 'call_2', type: 'function', function: { name: 'low_stock', arguments: '{}' } },
    ]);
    expect(state.finishReason).toBe('tool_calls');
  });

  it('fails on an error chunk, and keeps a last line without a newline', () => {
    expect(() => applyChunk({ content: '', toolCalls: [], finishReason: null }, { error: { message: 'overloaded' } })).toThrow('overloaded');
    const lines = new SseLines();
    expect(lines.push('data: {"a":1}\ndata: {"b"')).toEqual(['{"a":1}']);
    expect(lines.push(':2}')).toEqual([]);
    expect(lines.end()).toEqual(['{"b":2}']);
  });
});

describe('Claude streaming', () => {
  it('streams text, reports a tool round, and bills each call', async () => {
    const stream = jest
      .fn()
      .mockReturnValueOnce(
        fakeStream(['Let me check.'], { content: [{ type: 'text', text: 'Let me check.' }, { type: 'tool_use', id: 't1', name: 'low_stock', input: {} }], stop_reason: 'tool_use', usage: usage(100, 20) }),
      )
      .mockReturnValueOnce(fakeStream(['Sugar ', 'is low.'], { content: [{ type: 'text', text: 'Sugar is low.' }], stop_reason: 'end_turn', usage: usage(150, 10) }));
    const api = { create: jest.fn(), stream } as unknown as ClaudeMessages;
    const deltas: string[] = [];
    const rounds: string[][] = [];
    const calls: AiCallUsage[] = [];

    const result = await runClaudeConversation(
      api,
      request({ onText: (d) => deltas.push(d), onRoundEnd: (r) => rounds.push(r.toolNames), onUsage: (u) => calls.push(u) }),
      { provider: 'anthropic', effort: null, serverFallback: false, logger },
    );

    expect(result.text).toBe('Sugar is low.');
    expect(deltas).toEqual(['Let me check.', 'Sugar ', 'is low.']);
    expect(rounds).toEqual([['low_stock']]);
    expect(calls.map((c) => [c.round, c.inputTokens, c.outputTokens, c.estimated])).toEqual([
      [0, 100, 20, false],
      [1, 150, 10, false],
    ]);
    expect(api.create).not.toHaveBeenCalled();
  });

  it('bills a stopped stream from its partial usage, estimating the output, and starts no tool', async () => {
    const stop = new AbortController();
    const aborted = Object.assign(new Error('Request was aborted.'), { name: 'APIUserAbortError' });
    const api = { create: jest.fn(), stream: jest.fn(() => fakeStream(['x'.repeat(400)], aborted, usage(900, 1))) } as unknown as ClaudeMessages;
    const calls: AiCallUsage[] = [];
    const req = request({ onText: () => stop.abort(), onUsage: (u) => calls.push(u), signal: stop.signal });

    const failure = await runClaudeConversation(api, req, { provider: 'anthropic', effort: null, serverFallback: false, logger }).catch((e: unknown) => e);

    expect(isAbort(failure)).toBe(true);
    expect(calls).toEqual([expect.objectContaining({ inputTokens: 900, outputTokens: 100, estimated: true })]);
    expect(req.executeTool).not.toHaveBeenCalled();
  });

  it('bills an estimate of what a whole call was given when it is stopped, and nothing for one that failed', async () => {
    const stop = new AbortController();
    const failing = (error: Error) =>
      ({
        create: jest.fn(async () => {
          if (error.name === 'APIUserAbortError') stop.abort();
          throw error;
        }),
        stream: jest.fn(),
      }) as unknown as ClaudeMessages;
    const calls: AiCallUsage[] = [];
    const run = (error: Error, more: Partial<AiConversationRequest> = {}) =>
      runClaudeConversation(failing(error), request({ signal: stop.signal, onUsage: (u) => calls.push(u), ...more }), { provider: 'anthropic', effort: null, serverFallback: false, logger }).catch((e: unknown) => e);
    await run(new Error('overloaded'));
    expect(calls).toEqual([]);
    await run(Object.assign(new Error('Request was aborted.'), { name: 'APIUserAbortError' }), { system: 'x'.repeat(4_000) });
    expect(calls).toEqual([expect.objectContaining({ outputTokens: 0, estimated: true })]);
    expect(calls[0].inputTokens).toBeGreaterThanOrEqual(1_000);
  });

  it('does not call the model at all once the turn is stopped', async () => {
    const stop = new AbortController();
    stop.abort();
    const api = { create: jest.fn(), stream: jest.fn() } as unknown as ClaudeMessages;
    await expect(runClaudeConversation(api, request({ signal: stop.signal }), { provider: 'anthropic', effort: null, serverFallback: false, logger })).rejects.toThrow('stopped');
    expect(api.create).not.toHaveBeenCalled();
  });
});

describe('FallbackAiProvider while streaming', () => {
  const answer = { text: 'from backup', usage: { inputTokens: 1, outputTokens: 1 }, toolCallCount: 0, toolErrorCount: 0, toolRounds: 0, stopReason: 'end_turn' };
  const provider = (name: string, run: AiProvider['runConversation']): AiProvider => ({ name, supportsStreaming: true, isConfigured: () => true, runConversation: jest.fn(run) });

  it('voids what the main provider streamed before the backup answers', async () => {
    const main = provider('openai', async (req) => {
      req.onText?.('Partial ans');
      throw new Error('connection reset');
    });
    const backup = provider('anthropic', async (req) => {
      req.onText?.('from backup');
      return answer;
    });
    const events: string[] = [];
    await new FallbackAiProvider(main, backup, 'claude-sonnet-5-5').runConversation(
      request({ onText: (d) => events.push(`text:${d}`), onReset: () => events.push('reset') }),
    );
    expect(events).toEqual(['text:Partial ans', 'reset', 'text:from backup']);
  });

  it('does not hand a stopped turn to the backup', async () => {
    const main = provider('openai', async () => {
      throw turnAborted();
    });
    const backup = provider('anthropic', async () => answer);
    await expect(new FallbackAiProvider(main, backup, 'claude-sonnet-5-5').runConversation(request())).rejects.toThrow('stopped');
    expect(backup.runConversation).not.toHaveBeenCalled();
  });
});

describe('DeepSeek (OpenAI-compatible) streaming', () => {
  const sse = (lines: string[]) =>
    new Response(
      new ReadableStream({
        start: (controller) => {
          for (const line of lines) controller.enqueue(new TextEncoder().encode(line));
          controller.close();
        },
      }),
      { status: 200 },
    );
  const make = (providerName: string) =>
    new DeepSeekProvider({ get: jest.fn((key: string) => ({ AI_API_KEY: 'k', AI_PROVIDER: providerName })[key]) } as never);
  afterEach(() => jest.restoreAllMocks());

  it('streams text and asks DeepSeek for usage in the last chunk', async () => {
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue(
      sse(['data: {"choices":[{"delta":{"content":"Sugar "}}]}\n\n', 'data: {"choices":[{"delta":{"content":"is low."},"finish_reason":"stop"}]}\n\ndata: {"choices":[],"usage":{"prompt_tokens":50,"completion_tokens":4}}\n\ndata: [DONE]\n\n']),
    );
    const deltas: string[] = [];
    const calls: AiCallUsage[] = [];
    const result = await make('deepseek').runConversation(request({ model: 'deepseek-chat', onText: (d) => deltas.push(d), onUsage: (u) => calls.push(u) }));
    expect(result.text).toBe('Sugar is low.');
    expect(deltas).toEqual(['Sugar ', 'is low.']);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({ stream: true, stream_options: { include_usage: true } });
    expect(calls).toEqual([expect.objectContaining({ inputTokens: 50, outputTokens: 4, estimated: false })]);
  });

  it('asks again, and resets what was streamed, when the reply is a tool call written as text', async () => {
    const fetchMock = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(sse(['data: {"choices":[{"delta":{"content":"Let me check:\\n\\n< | DSML | function_calls"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n']))
      .mockResolvedValueOnce(sse(['data: {"choices":[{"delta":{"content":"Main and Back Store."},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n']));
    const onReset = jest.fn();
    const result = await make('deepseek').runConversation(request({ model: 'deepseek-chat', onText: () => undefined, onReset }));
    expect(result.text).toBe('Main and Back Store.');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  it('bills an estimate of what a whole call was given when it is stopped', async () => {
    const stop = new AbortController();
    jest.spyOn(global, 'fetch').mockImplementation(async () => {
      stop.abort();
      throw Object.assign(new Error('This operation was aborted'), { name: 'AbortError' });
    });
    const calls: AiCallUsage[] = [];
    const failure = await make('deepseek')
      .runConversation(request({ model: 'deepseek-chat', system: 'x'.repeat(4_000), onUsage: (u) => calls.push(u), signal: stop.signal }))
      .catch((e: unknown) => e);
    expect(isAbort(failure)).toBe(true);
    expect(calls).toEqual([expect.objectContaining({ round: 0, estimated: true })]);
    expect(calls[0].inputTokens).toBeGreaterThanOrEqual(1_000);
  });

  it('estimates usage where the endpoint is not asked for it', async () => {
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue(sse(['data: {"choices":[{"delta":{"content":"Done."},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n']));
    const calls: AiCallUsage[] = [];
    await make('openai').runConversation(request({ model: 'gpt-x', onText: () => undefined, onUsage: (u) => calls.push(u) }));
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).not.toHaveProperty('stream_options');
    expect(calls).toEqual([expect.objectContaining({ estimated: true, outputTokens: 2 })]);
  });
});
