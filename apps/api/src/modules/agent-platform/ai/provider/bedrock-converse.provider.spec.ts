import type { AiConversationRequest } from './ai-provider.interface';
import { selectVisionProvider } from './ai-provider.factory';
import { BedrockConverseProvider } from './bedrock-converse.provider';

const send = jest.fn();
jest.mock('@aws-sdk/client-bedrock-runtime', () => ({
  BedrockRuntimeClient: jest.fn().mockImplementation(() => ({ send })),
  ConverseCommand: jest.fn().mockImplementation((input: unknown) => ({ input })),
}));

const config = (values: Record<string, unknown>) => ({ get: jest.fn((key: string) => values[key]) }) as never;
const nova = () => new BedrockConverseProvider(config({ BEDROCK_REGION: 'ap-south-1' }));
const request = (over: Partial<AiConversationRequest> = {}): AiConversationRequest => ({
  model: 'apac.amazon.nova-pro-v1:0',
  system: 'Read the paper.',
  maxTokens: 16_000,
  history: [],
  userMessage: 'order list',
  tools: [],
  executeTool: jest.fn(),
  maxToolRounds: 0,
  attachments: [
    { kind: 'image', mediaType: 'image/jpeg', data: Buffer.from('jpg').toString('base64'), name: 'a.jpg' },
    { kind: 'pdf', mediaType: 'application/pdf', data: Buffer.from('pdf').toString('base64'), name: 'bill (1)_x.pdf' },
  ],
  ...over,
});
const usage = { inputTokens: 900, outputTokens: 40 };

describe('BedrockConverseProvider', () => {
  beforeEach(() => send.mockReset());

  it('sends the photo and the PDF with the words, forces the shape, and returns it as the reply', async () => {
    send.mockResolvedValue({ output: { message: { content: [{ toolUse: { name: 'give_answer', input: { lines: [1] } } }] } }, stopReason: 'tool_use', usage });
    const onUsage = jest.fn();
    const schema = { type: 'object', properties: { lines: { type: 'array' } } };
    const result = await nova().runConversation(request({ responseSchema: schema, onUsage }));

    expect(result.text).toBe('{"lines":[1]}');
    const sent = send.mock.calls[0][0].input;
    expect(sent.messages[0].content.map((b: object) => Object.keys(b)[0])).toEqual(['image', 'document', 'text']);
    expect(sent.messages[0].content[1].document.name).toBe('paper 2');
    expect(sent.toolConfig.tools[0].toolSpec.inputSchema.json).toBe(schema);
    expect(sent.inferenceConfig.maxTokens).toBe(10_000);
    expect(onUsage).toHaveBeenCalledWith(expect.objectContaining({ provider: 'bedrock-converse', inputTokens: 900, outputTokens: 40, estimated: false }));
  });

  it('puts back as null a field Nova left out, only where null is allowed', async () => {
    const optional = { anyOf: [{ type: 'string' }, { type: 'null' }] };
    const schema = { type: 'object', properties: { kind: { type: 'string' }, notes: optional, lines: { type: 'array', items: { type: 'object', properties: { rate: optional } } } } };
    send.mockResolvedValue({ output: { message: { content: [{ toolUse: { name: 'give_answer', input: { lines: [{}] } } }] } }, stopReason: 'tool_use', usage });
    const result = await nova().runConversation(request({ responseSchema: schema }));
    expect(JSON.parse(result.text)).toEqual({ lines: [{ rate: null }], notes: null });
  });

  it('only offers Kimi the tool, with no temperature, and reads a reply written as text', async () => {
    const schema = { type: 'object', properties: { lines: { type: 'array' }, notes: { anyOf: [{ type: 'string' }, { type: 'null' }] } } };
    send.mockResolvedValue({ output: { message: { content: [{ text: 'Here it is:\n{"lines":[2]}' }] } }, stopReason: 'end_turn', usage });
    const result = await nova().runConversation(request({ model: 'in.moonshotai.kimi-k3.1', responseSchema: schema }));

    expect(JSON.parse(result.text)).toEqual({ lines: [2], notes: null });
    const sent = send.mock.calls[0][0].input;
    expect(sent.toolConfig.toolChoice).toBeUndefined();
    expect(sent.inferenceConfig).toEqual({ maxTokens: 16_000 });
    expect(selectVisionProvider(config({ AI_VISION_PROVIDER: 'kimi' }), {} as never, {} as never, nova())?.model).toBe('in.moonshotai.kimi-k3');
  });

  it('passes the effort on to Kimi, leaves it out when none is given, and never sends it to Nova', async () => {
    send.mockResolvedValue({ output: { message: { content: [{ text: '{}' }] } }, stopReason: 'end_turn', usage });
    const sent = async (over: Partial<AiConversationRequest>) => {
      await nova().runConversation(request(over));
      return send.mock.lastCall![0].input;
    };
    expect((await sent({ model: 'in.moonshotai.kimi-k3.1', effort: 'medium' })).additionalModelRequestFields).toEqual({ reasoning_effort: 'medium' });
    expect(await sent({ model: 'in.moonshotai.kimi-k3.1' })).not.toHaveProperty('additionalModelRequestFields');
    expect(await sent({ effort: 'medium' })).not.toHaveProperty('additionalModelRequestFields');
    // The first one goes on as it was measured.
    expect(await sent({ model: 'in.moonshotai.kimi-k3', effort: 'medium' })).not.toHaveProperty('additionalModelRequestFields');
  });

  it('takes PDFs with Nova and not with any Kimi', () => {
    expect(nova().readsPdfs('apac.amazon.nova-pro-v1:0')).toBe(true);
    for (const model of ['in.moonshotai.kimi-k3', 'in.moonshotai.kimi-k3.1', 'global.moonshotai.kimi-k3.2-flash']) expect(nova().readsPdfs(model)).toBe(false);
  });

  it('tells a call that took too long from a turn the person stopped', async () => {
    // As the AWS client does it: one name for both.
    send.mockImplementation(
      (_command: unknown, { abortSignal }: { abortSignal: AbortSignal }) =>
        new Promise((_resolve, reject) => abortSignal.addEventListener('abort', () => reject(Object.assign(new Error('Request aborted'), { name: 'AbortError' })))),
    );
    const stop = new AbortController();
    await expect(nova().runConversation(request({ timeoutMs: 1, signal: stop.signal }))).rejects.toMatchObject({ name: 'TimeoutError' });

    const stopped = nova().runConversation(request({ signal: stop.signal }));
    stop.abort();
    await expect(stopped).rejects.toMatchObject({ name: 'AbortError' });

    send.mockRejectedValue(new Error('Too many requests'));
    await expect(nova().runConversation(request())).rejects.toThrow('Too many requests');
  });

  it('takes the code fence off a JSON reply asked for as text, and reports a blocked picture as a refusal', async () => {
    send.mockResolvedValueOnce({ output: { message: { content: [{ text: '```json\n{"a":1}\n```' }] } }, stopReason: 'end_turn', usage });
    expect((await nova().runConversation(request())).text).toBe('{"a":1}');
    send.mockResolvedValueOnce({ output: { message: { content: [] } }, stopReason: 'content_filtered', usage });
    expect((await nova().runConversation(request())).stopReason).toBe('refusal');
  });

  it('is chosen by AI_VISION_PROVIDER=nova, and refuses tools', async () => {
    const provider = nova();
    const vision = selectVisionProvider(config({ AI_VISION_PROVIDER: 'nova' }), {} as never, {} as never, provider);
    expect(vision).toEqual({ provider, model: 'apac.amazon.nova-pro-v1:0' });
    await expect(provider.runConversation(request({ tools: [{ name: 't', description: 'd', inputSchema: {} }] }))).rejects.toThrow(/does not run tools/);
  });
});
