import type { ConfigService } from '@nestjs/config';
import type { AiConversationRequest } from './ai-provider.interface';
import { BedrockToolsProvider } from './bedrock-tools.provider';

const send = jest.fn();
jest.mock('@aws-sdk/client-bedrock-runtime', () => ({
  BedrockRuntimeClient: jest.fn().mockImplementation(() => ({ send })),
  ConverseCommand: jest.fn().mockImplementation((input: unknown) => ({ input })),
}));

const config = { get: (k: string) => (k === 'BEDROCK_REGION' ? 'ap-south-1' : undefined) } as unknown as ConfigService;
const base = (over: Partial<AiConversationRequest> = {}): AiConversationRequest => ({
  model: 'global.anthropic.claude-sonnet-4-6',
  system: 'sys',
  maxTokens: 100,
  history: [],
  userMessage: 'low stock?',
  tools: [{ name: 'low_stock', description: 'd', inputSchema: { type: 'object', properties: {} } }],
  executeTool: jest.fn().mockResolvedValue({ content: '[{"description":"Pen"}]' }),
  maxToolRounds: 3,
  ...over,
});
const reply = (content: unknown[], stopReason: string) => ({ output: { message: { role: 'assistant', content } }, stopReason, usage: { inputTokens: 10, outputTokens: 5 } });

describe('BedrockToolsProvider', () => {
  beforeEach(() => send.mockReset());

  it('runs a tool and sends its result back, then returns the final words with summed usage', async () => {
    send
      .mockResolvedValueOnce(reply([{ toolUse: { toolUseId: 'a', name: 'low_stock', input: { shop_id: 's1' } } }], 'tool_use'))
      .mockResolvedValueOnce(reply([{ text: 'Pen is low.' }], 'end_turn'));
    const req = base();
    const out = await new BedrockToolsProvider(config).runConversation(req);
    expect(req.executeTool).toHaveBeenCalledWith({ id: 'a', name: 'low_stock', input: { shop_id: 's1' } });
    expect(out).toMatchObject({ text: 'Pen is low.', usage: { inputTokens: 20, outputTokens: 10 }, toolCallCount: 1, toolRounds: 1, stopReason: 'end_turn' });
    const second = send.mock.calls[1]![0].input.messages as { role: string; content: unknown[] }[];
    expect(second.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(second[2]!.content[0]).toEqual({ toolResult: { toolUseId: 'a', content: [{ text: '[{"description":"Pen"}]' }], status: 'success' } });
  });

  it('marks a failed tool as an error for the model, and counts it', async () => {
    send.mockResolvedValueOnce(reply([{ toolUse: { toolUseId: 'a', name: 'low_stock', input: {} } }], 'tool_use')).mockResolvedValueOnce(reply([{ text: 'Could not.' }], 'end_turn'));
    const out = await new BedrockToolsProvider(config).runConversation(base({ executeTool: jest.fn().mockResolvedValue({ content: 'Tool failed', isError: true }) }));
    expect(out.toolErrorCount).toBe(1);
    expect((send.mock.calls[1]![0].input.messages as { content: { toolResult?: { status: string } }[] }[])[2]!.content[0]!.toolResult!.status).toBe('error');
  });

  it('stops after the allowed rounds and says nothing rather than a half answer', async () => {
    send.mockResolvedValue(reply([{ text: 'one more lookup' }, { toolUse: { toolUseId: 'a', name: 'low_stock', input: {} } }], 'tool_use'));
    const out = await new BedrockToolsProvider(config).runConversation(base({ maxToolRounds: 2 }));
    expect(out.text).toBe('');
    expect(out.toolRounds).toBe(2);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('sends history that starts with the user and alternates, with no tools block when there are none', async () => {
    send.mockResolvedValueOnce(reply([{ text: 'Hi.' }], 'end_turn'));
    await new BedrockToolsProvider(config).runConversation(
      base({ tools: [], history: [{ role: 'assistant', text: 'orphan' }, { role: 'user', text: 'a' }, { role: 'user', text: 'b' }, { role: 'assistant', text: 'c' }] }),
    );
    const input = send.mock.calls[0]![0].input;
    expect(input.toolConfig).toBeUndefined();
    expect(input.messages.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(input.messages[0].content[0].text).toBe('a\n\nb');
  });
});
