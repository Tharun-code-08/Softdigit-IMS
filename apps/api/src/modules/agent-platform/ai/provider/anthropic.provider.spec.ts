import { AnthropicProvider } from './anthropic.provider';
import type { AiConversationRequest } from './ai-provider.interface';

const create = jest.fn();
const constructed: Array<Record<string, unknown>> = [];
jest.mock('@anthropic-ai/sdk', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation((options: Record<string, unknown>) => {
    constructed.push(options);
    return { beta: { messages: { create } } };
  }),
}));

function buildProvider(values: Record<string, unknown> = { ANTHROPIC_API_KEY: 'test-key', AI_EFFORT: 'medium' }) {
  return new AnthropicProvider({ get: jest.fn((key: string) => values[key]) } as never);
}

function message(body: {
  content: Array<Record<string, unknown>>;
  stop_reason: string;
  usage?: Record<string, number>;
  stop_details?: Record<string, unknown> | null;
}) {
  return { usage: { input_tokens: 100, output_tokens: 20, ...body.usage }, stop_details: null, ...body };
}

function baseRequest(overrides: Partial<AiConversationRequest> = {}): AiConversationRequest {
  return {
    model: 'claude-opus-5-5',
    system: 'You are a test assistant.',
    maxTokens: 8_000,
    history: [],
    userMessage: 'how many pens?',
    tools: [{ name: 'check_stock', description: 'stock', inputSchema: { type: 'object', properties: { query: { type: 'string' } } } }],
    executeTool: jest.fn().mockResolvedValue({ content: '[{"totalStock":42}]' }),
    maxToolRounds: 3,
    ...overrides,
  };
}

describe('AnthropicProvider', () => {
  beforeEach(() => {
    create.mockReset();
    constructed.length = 0;
  });

  it('is unconfigured without a key and refuses to run', async () => {
    const provider = buildProvider({});
    expect(provider.isConfigured()).toBe(false);
    await expect(provider.runConversation(baseRequest())).rejects.toThrow(/not configured/);
    expect(create).not.toHaveBeenCalled();
  });

  it('falls back to AI_API_KEY', () => {
    expect(buildProvider({ AI_API_KEY: 'shared' }).isConfigured()).toBe(true);
  });

  it('runs the tool loop and returns the final text with usage summed', async () => {
    const executeTool = jest.fn().mockResolvedValue({ content: '[{"totalStock":42}]' });
    create
      .mockResolvedValueOnce(
        message({
          stop_reason: 'tool_use',
          content: [
            { type: 'thinking', thinking: '', signature: 'sig' },
            { type: 'tool_use', id: 'tu1', name: 'check_stock', input: { query: 'pen' } },
          ],
          usage: { input_tokens: 100, output_tokens: 30, cache_read_input_tokens: 50 },
        }),
      )
      .mockResolvedValueOnce(
        message({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'You have 42 pens.' }], usage: { input_tokens: 150, output_tokens: 10 } }),
      );

    const result = await buildProvider().runConversation(baseRequest({ executeTool }));

    expect(result).toEqual({
      text: 'You have 42 pens.',
      usage: { inputTokens: 300, outputTokens: 40 },
      toolCallCount: 1,
      toolErrorCount: 0,
      toolRounds: 1,
      stopReason: 'end_turn',
    });
    expect(executeTool).toHaveBeenCalledWith({ id: 'tu1', name: 'check_stock', input: { query: 'pen' } });
    expect(constructed[0]).toEqual(expect.objectContaining({ apiKey: 'test-key', maxRetries: 2 }));

    const first = create.mock.calls[0][0];
    expect(first.model).toBe('claude-opus-5-5');
    expect(first.max_tokens).toBe(8_000);
    expect(first.output_config).toEqual({ effort: 'medium' });
    expect(first.betas).toEqual(['server-side-fallback-2026-07-01']);
    expect(first.fallbacks).toBe('default');
    expect(first.thinking).toBeUndefined();
    expect(first.system).toEqual([{ type: 'text', text: 'You are a test assistant.', cache_control: { type: 'ephemeral' } }]);
    expect(first.tools[0]).toEqual(expect.objectContaining({ name: 'check_stock', input_schema: expect.objectContaining({ type: 'object' }) }));

    // The assistant turn goes back whole (thinking included) with every result in one user message.
    const second = create.mock.calls[1][0];
    expect(second.messages.slice(-2)).toEqual([
      { role: 'assistant', content: expect.arrayContaining([expect.objectContaining({ type: 'thinking' })]) },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: '[{"totalStock":42}]' }] },
    ]);
  });

  it('marks failed tools as errors', async () => {
    create
      .mockResolvedValueOnce(message({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'tu1', name: 'check_stock', input: {} }] }))
      .mockResolvedValueOnce(message({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Could not check.' }] }));
    const result = await buildProvider().runConversation(
      baseRequest({ executeTool: jest.fn().mockResolvedValue({ content: 'Tool failed', isError: true }) }),
    );
    expect(result.toolErrorCount).toBe(1);
    expect(create.mock.calls[1][0].messages.at(-1).content[0]).toEqual(expect.objectContaining({ is_error: true }));
  });

  it('sends the operator note as a system message after the user message', async () => {
    create.mockResolvedValueOnce(message({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }] }));
    await buildProvider().runConversation(
      baseRequest({
        operatorNote: 'Rules still apply.',
        history: [
          { role: 'assistant', text: 'orphan reply' },
          { role: 'user', text: 'hi' },
          { role: 'assistant', text: 'Hello!' },
        ],
      }),
    );
    const { messages, system } = create.mock.calls[0][0];
    expect(messages).toEqual([
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'Hello!' },
      { role: 'user', content: 'how many pens?' },
      { role: 'system', content: 'Rules still apply.' },
    ]);
    expect(system[0].text).toBe('You are a test assistant.');
  });

  it('puts the operator note in the system prompt for models without the operator channel', async () => {
    create.mockResolvedValueOnce(message({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }] }));
    await buildProvider().runConversation(baseRequest({ model: 'claude-sonnet-5', operatorNote: 'Rules still apply.' }));
    const request = create.mock.calls[0][0];
    expect(request.messages.some((m: { role: string }) => m.role === 'system')).toBe(false);
    expect(request.system[0].text).toContain('Rules still apply.');
    expect(request.fallbacks).toBeUndefined();
  });

  it('returns no text on a refusal so the caller answers', async () => {
    create.mockResolvedValueOnce(
      message({ stop_reason: 'refusal', content: [{ type: 'text', text: 'partial' }], stop_details: { type: 'refusal', category: 'cyber' } }),
    );
    const executeTool = jest.fn();
    const result = await buildProvider().runConversation(baseRequest({ executeTool }));
    expect(result.text).toBe('');
    expect(result.stopReason).toBe('refusal');
    expect(executeTool).not.toHaveBeenCalled();
  });

  it('never runs a tool call cut off by max_tokens, and stops at the round limit', async () => {
    const executeTool = jest.fn().mockResolvedValue({ content: '{}' });
    create.mockResolvedValueOnce(message({ stop_reason: 'max_tokens', content: [{ type: 'tool_use', id: 'tu1', name: 'check_stock', input: {} }] }));
    expect((await buildProvider().runConversation(baseRequest({ executeTool }))).stopReason).toBe('max_tokens');
    expect(executeTool).not.toHaveBeenCalled();

    create.mockReset();
    create.mockResolvedValue(message({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'tu', name: 'check_stock', input: {} }] }));
    const result = await buildProvider().runConversation(baseRequest({ executeTool, maxToolRounds: 2 }));
    expect(result.toolRounds).toBe(2);
    expect(create).toHaveBeenCalledTimes(3);
  });

  it('leaves effort to the model when AI_EFFORT is unset or invalid', async () => {
    create.mockResolvedValue(message({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }] }));
    await buildProvider({ ANTHROPIC_API_KEY: 'k', AI_EFFORT: 'turbo' }).runConversation(baseRequest());
    expect(create.mock.calls[0][0].output_config).toBeUndefined();
  });
});
