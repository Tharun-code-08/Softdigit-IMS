import { DeepSeekProvider } from './deepseek.provider';
import type { AiConversationRequest } from './ai-provider.interface';

function buildProvider(configValues: Record<string, unknown> = { AI_API_KEY: 'sk-test' }) {
  const config = { get: jest.fn((key: string) => configValues[key]) };
  return new DeepSeekProvider(config as never);
}

function chatResponse(body: {
  content?: string | null;
  toolCalls?: Array<{ id: string; name: string; args: string }>;
  finishReason?: string;
  usage?: { prompt_tokens: number; completion_tokens: number };
}) {
  return {
    ok: true,
    json: async () => ({
      choices: [
        {
          message: {
            content: body.content ?? null,
            ...(body.toolCalls
              ? {
                  tool_calls: body.toolCalls.map((c) => ({
                    id: c.id,
                    type: 'function',
                    function: { name: c.name, arguments: c.args },
                  })),
                }
              : {}),
          },
          finish_reason: body.finishReason ?? 'stop',
        },
      ],
      usage: body.usage ?? { prompt_tokens: 10, completion_tokens: 5 },
    }),
  } as Response;
}

function baseRequest(overrides: Partial<AiConversationRequest> = {}): AiConversationRequest {
  return {
    model: 'deepseek-chat',
    system: 'You are a test assistant.',
    maxTokens: 512,
    history: [],
    userMessage: 'how much stock?',
    tools: [
      {
        name: 'check_stock',
        description: 'stock',
        inputSchema: { type: 'object', properties: { query: { type: 'string' } } },
      },
    ],
    executeTool: jest.fn().mockResolvedValue({ content: '[{"totalStock":42}]' }),
    maxToolRounds: 3,
    ...overrides,
  };
}

describe('DeepSeekProvider', () => {
  const fetchMock = jest.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  it('is unconfigured without AI_API_KEY and refuses to run', async () => {
    const provider = buildProvider({});
    expect(provider.isConfigured()).toBe(false);
    await expect(provider.runConversation(baseRequest())).rejects.toThrow(/not configured/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns text and accumulated usage for a plain answer', async () => {
    const provider = buildProvider();
    fetchMock.mockResolvedValueOnce(
      chatResponse({ content: '42 pens in stock.', usage: { prompt_tokens: 100, completion_tokens: 20 } }),
    );

    const result = await provider.runConversation(baseRequest());

    expect(result.text).toBe('42 pens in stock.');
    expect(result.usage).toEqual({ inputTokens: 100, outputTokens: 20 });
    expect(result.toolCallCount).toBe(0);
    expect(result.stopReason).toBe('stop');

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.deepseek.com/chat/completions');
    const sent = JSON.parse(String(init.body));
    expect(sent.model).toBe('deepseek-chat');
    expect(sent.messages[0]).toEqual({ role: 'system', content: 'You are a test assistant.' });
    expect(sent.tools[0].function.name).toBe('check_stock');
  });

  it('runs the tool loop: executes tool calls and feeds results back', async () => {
    const provider = buildProvider();
    fetchMock
      .mockResolvedValueOnce(
        chatResponse({
          toolCalls: [{ id: 'call_1', name: 'check_stock', args: '{"query":"pens"}' }],
          finishReason: 'tool_calls',
          usage: { prompt_tokens: 100, completion_tokens: 30 },
        }),
      )
      .mockResolvedValueOnce(
        chatResponse({ content: 'There are 42 pens.', usage: { prompt_tokens: 150, completion_tokens: 10 } }),
      );

    const request = baseRequest();
    const result = await provider.runConversation(request);

    expect(request.executeTool).toHaveBeenCalledWith({
      id: 'call_1',
      name: 'check_stock',
      input: { query: 'pens' },
    });
    expect(result.text).toBe('There are 42 pens.');
    expect(result.toolCallCount).toBe(1);
    expect(result.toolErrorCount).toBe(0);
    expect(result.usage).toEqual({ inputTokens: 250, outputTokens: 40 });

    // Second request must replay the assistant tool_calls turn + tool result.
    const secondBody = JSON.parse(String((fetchMock.mock.calls[1] as [string, RequestInit])[1].body));
    const roles = secondBody.messages.map((m: { role: string }) => m.role);
    expect(roles).toEqual(['system', 'user', 'assistant', 'tool']);
    expect(secondBody.messages[3]).toEqual({
      role: 'tool',
      tool_call_id: 'call_1',
      content: '[{"totalStock":42}]',
    });
  });

  it('feeds an error tool-result back on malformed tool arguments', async () => {
    const provider = buildProvider();
    fetchMock
      .mockResolvedValueOnce(
        chatResponse({
          toolCalls: [{ id: 'call_1', name: 'check_stock', args: '{not json' }],
          finishReason: 'tool_calls',
        }),
      )
      .mockResolvedValueOnce(chatResponse({ content: 'Sorry, retry?' }));

    const request = baseRequest();
    const result = await provider.runConversation(request);

    expect(request.executeTool).not.toHaveBeenCalled();
    expect(result.toolErrorCount).toBe(1);
    expect(result.text).toBe('Sorry, retry?');
  });

  it('throws a clear error on non-2xx responses', async () => {
    const provider = buildProvider();
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 401,
      json: async () => ({ error: { message: 'Invalid API key' } }),
    } as Response);

    await expect(provider.runConversation(baseRequest())).rejects.toThrow(
      /DeepSeek request failed \(401\): Invalid API key/,
    );
  });

  it('stops looping at maxToolRounds and returns the last text', async () => {
    const provider = buildProvider();
    fetchMock.mockResolvedValue(
      chatResponse({
        content: 'still working',
        toolCalls: [{ id: 'c', name: 'check_stock', args: '{}' }],
        finishReason: 'tool_calls',
      }),
    );

    const result = await provider.runConversation(baseRequest({ maxToolRounds: 2 }));
    // rounds 0 and 1 execute tools; the third response is returned as-is.
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(result.toolCallCount).toBe(2);
    expect(result.text).toBe('still working');
  });
  describe('a reply that wrote a tool call as text', () => {
    const leaked = 'Let me check what warehouses are available:\n\n< | DSML | function_calls';

    it('is never returned: the model is asked once more, with a note, and the good answer is used', async () => {
      const provider = buildProvider();
      fetchMock
        .mockResolvedValueOnce(chatResponse({ content: leaked }))
        .mockResolvedValueOnce(chatResponse({ content: 'Your warehouses are Main and Back Store.' }));
      const request = baseRequest();
      const result = await provider.runConversation(request);

      expect(result.text).toBe('Your warehouses are Main and Back Store.');
      expect(fetchMock).toHaveBeenCalledTimes(2);
      // The bad reply is not kept in the conversation; a note says what went wrong.
      const second = JSON.parse(fetchMock.mock.calls[1][1].body as string) as { messages: Array<{ role: string; content: string }> };
      expect(second.messages.some((m) => m.content.includes('DSML'))).toBe(false);
      expect(second.messages.at(-1)).toEqual({ role: 'system', content: expect.stringMatching(/tool call as text/i) });
      expect(request.executeTool).not.toHaveBeenCalled();
    });

    it('throws when it happens again before any tool ran, so the backup provider can take the turn', async () => {
      const provider = buildProvider();
      fetchMock.mockResolvedValue(chatResponse({ content: leaked }));
      await expect(provider.runConversation(baseRequest())).rejects.toThrow(/tool call as text twice/);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('after a tool has run, keeps that work and returns no text instead of the markup', async () => {
      const provider = buildProvider();
      fetchMock
        .mockResolvedValueOnce(chatResponse({ toolCalls: [{ id: 'c1', name: 'check_stock', args: '{"query":"pen"}' }] }))
        .mockResolvedValue(chatResponse({ content: leaked }));
      const result = await provider.runConversation(baseRequest());
      expect(result.text).toBe('');
      expect(result.stopReason).toBe('tool_markup');
      expect(result.toolCallCount).toBe(1);
    });
  });

  describe('a turn that ends with nothing said', () => {
    const bodyOf = (n: number) => JSON.parse(fetchMock.mock.calls[n][1].body as string) as { messages: Array<{ role: string; content: string }>; tools?: unknown[] };

    it('is asked once more with a note, and the tools stay on so it can still draft', async () => {
      const provider = buildProvider();
      fetchMock
        .mockResolvedValueOnce(chatResponse({ toolCalls: [{ id: 'c1', name: 'check_stock', args: '{"query":"pen"}' }] }))
        .mockResolvedValueOnce(chatResponse({ content: '' }))
        .mockResolvedValueOnce(chatResponse({ content: 'Blue Pen: 42 in stock.' }));
      const result = await provider.runConversation(baseRequest());
      expect(result.text).toBe('Blue Pen: 42 in stock.');
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(bodyOf(2).messages.at(-1)).toEqual({ role: 'system', content: expect.stringMatching(/not said anything/i) });
      expect(bodyOf(2).tools).toBeDefined();
    });

    it('asks only once: a second silence is returned as it is', async () => {
      const provider = buildProvider();
      fetchMock.mockResolvedValue(chatResponse({ content: '' }));
      const result = await provider.runConversation(baseRequest());
      expect(result.text).toBe('');
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('at the lookup limit, the extra call is for words only: no tools', async () => {
      const provider = buildProvider();
      const again = () => chatResponse({ toolCalls: [{ id: 'c', name: 'check_stock', args: '{"query":"pen"}' }] });
      fetchMock
        .mockResolvedValueOnce(again())
        .mockResolvedValueOnce(again())
        .mockResolvedValueOnce(again())
        .mockResolvedValueOnce(again())
        .mockResolvedValueOnce(chatResponse({ content: 'I found 42 Blue Pens so far.' }));
      const result = await provider.runConversation(baseRequest({ maxToolRounds: 3 }));
      expect(result.text).toBe('I found 42 Blue Pens so far.');
      expect(bodyOf(4).tools).toBeUndefined();
      expect(bodyOf(3).tools).toBeDefined();
    });

    it('does not add a note to a turn that did say something', async () => {
      const provider = buildProvider();
      fetchMock.mockResolvedValueOnce(chatResponse({ content: 'Hello.' }));
      await provider.runConversation(baseRequest());
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('a turn that has to begin with a tool', () => {
    const bodies = () => (fetchMock.mock.calls as Array<[string, RequestInit]>).map(([, init]) => JSON.parse(String(init.body)) as Record<string, unknown>);
    const choices = () => bodies().map((body) => body.tool_choice);
    const lookedUp = () => chatResponse({ toolCalls: [{ id: 'c', name: 'check_stock', args: '{"query":"pen"}' }] });
    const failed = (status: number, message: string) => ({ ok: false, status, json: async () => ({ error: { message } }) }) as Response;
    const streamed = (chunk: Record<string, unknown>) =>
      ({ ok: true, body: (async function* () { yield new TextEncoder().encode(`data: ${JSON.stringify({ choices: [chunk] })}\n\ndata: [DONE]\n\n`); })() }) as unknown as Response;

    it('asks for one in its first call only, and in no other turn', async () => {
      fetchMock.mockResolvedValueOnce(lookedUp()).mockResolvedValueOnce(chatResponse({ content: '42.' })).mockResolvedValueOnce(chatResponse({ content: 'Hello.' }));
      const provider = buildProvider();
      expect((await provider.runConversation(baseRequest({ mustUseTool: true }))).text).toBe('42.');
      await provider.runConversation(baseRequest());
      expect(choices()).toEqual(['required', undefined, undefined]);
    });

    it('does not ask for one again when nothing was said, or when there is no tool', async () => {
      fetchMock.mockResolvedValueOnce(chatResponse({ content: '' })).mockResolvedValueOnce(chatResponse({ content: '42.' })).mockResolvedValueOnce(chatResponse({ content: 'Hello.' }));
      const provider = buildProvider();
      await provider.runConversation(baseRequest({ mustUseTool: true }));
      await provider.runConversation(baseRequest({ mustUseTool: true, tools: [] }));
      expect(choices()).toEqual(['required', undefined, undefined]);
    });

    it.each([400, 422])('makes the same call once without it when it is refused (%s), and never sends it to that model again', async (status) => {
      fetchMock
        .mockResolvedValueOnce(failed(status, 'This model does not support tool_choice required.'))
        .mockResolvedValueOnce(lookedUp())
        .mockResolvedValueOnce(chatResponse({ content: '42.' }))
        .mockResolvedValueOnce(chatResponse({ content: '42.' }))
        .mockResolvedValueOnce(chatResponse({ content: '42.' }));
      const provider = buildProvider();
      const onUsage = jest.fn();
      expect((await provider.runConversation(baseRequest({ mustUseTool: true, onUsage }))).text).toBe('42.');
      expect(bodies()[0]).toEqual({ ...bodies()[1], tool_choice: 'required' });
      // The refused call is not billed.
      expect(onUsage).toHaveBeenCalledTimes(2);
      await provider.runConversation(baseRequest({ mustUseTool: true }));
      await provider.runConversation(baseRequest({ mustUseTool: true, model: 'another-model' }));
      expect(choices()).toEqual(['required', undefined, undefined, undefined, 'required']);
    });

    it('fails as ever when the call is refused without it too, and does not hold that against the field', async () => {
      fetchMock.mockResolvedValueOnce(failed(400, 'Too long.')).mockResolvedValueOnce(failed(400, 'Too long.')).mockResolvedValueOnce(chatResponse({ content: '42.' }));
      const provider = buildProvider();
      await expect(provider.runConversation(baseRequest({ mustUseTool: true }))).rejects.toThrow('DeepSeek request failed (400): Too long.');
      await provider.runConversation(baseRequest({ mustUseTool: true }));
      expect(choices()).toEqual(['required', undefined, 'required']);
    });

    it.each([401, 429, 503])('does not ask again after another failure (%s)', async (status) => {
      fetchMock.mockResolvedValueOnce(failed(status, 'No.'));
      await expect(buildProvider().runConversation(baseRequest({ mustUseTool: true }))).rejects.toThrow(`(${status})`);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('does the same in a streamed turn', async () => {
      fetchMock
        .mockResolvedValueOnce(failed(400, 'No.'))
        .mockResolvedValueOnce(streamed({ delta: { tool_calls: [{ index: 0, id: 'c', function: { name: 'check_stock', arguments: '{}' } }] }, finish_reason: 'tool_calls' }))
        .mockResolvedValueOnce(streamed({ delta: { content: '42.' }, finish_reason: 'stop' }));
      const shown: string[] = [];
      const out = await buildProvider().runConversation(baseRequest({ mustUseTool: true, onText: (delta) => shown.push(delta) }));
      expect([out.text, out.toolCallCount, shown.join('')]).toEqual(['42.', 1, '42.']);
      expect(choices()).toEqual(['required', undefined, undefined]);
    });
  });

  describe('temperature', () => {
    const sentTemperature = async (values: Record<string, unknown>) => {
      fetchMock.mockResolvedValueOnce(chatResponse({ content: 'ok' }));
      await buildProvider({ AI_API_KEY: 'sk-test', ...values }).runConversation(baseRequest());
      return JSON.parse(String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body)).temperature;
    };
    it('is low unless set: the same question gets the same answer', async () => {
      expect(await sentTemperature({})).toBe(0.2);
    });
    it('follows AI_TEMPERATURE, including 0', async () => {
      expect(await sentTemperature({ AI_TEMPERATURE: '0' })).toBe(0);
    });
    it('is left out when AI_TEMPERATURE is off, and falls back to the default when it is nonsense', async () => {
      expect(await sentTemperature({ AI_TEMPERATURE: 'off' })).toBeUndefined();
      fetchMock.mockReset();
      expect(await sentTemperature({ AI_TEMPERATURE: '9' })).toBe(0.2);
    });
  });
});
