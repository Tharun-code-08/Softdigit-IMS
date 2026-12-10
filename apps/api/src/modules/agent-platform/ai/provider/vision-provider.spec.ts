import type { AiConversationRequest, AiProvider } from './ai-provider.interface';
import { selectVisionProvider } from './ai-provider.factory';
import { BedrockProvider } from './bedrock.provider';
import { AnthropicProvider } from './anthropic.provider';
import { baseModelId } from './claude-messages';

const bedrockCreate = jest.fn();
const bedrockOptions: Array<Record<string, unknown>> = [];
jest.mock('@anthropic-ai/bedrock-sdk', () => ({
  AnthropicBedrockMantle: jest.fn().mockImplementation((options: Record<string, unknown>) => {
    bedrockOptions.push(options);
    return { beta: { messages: { create: bedrockCreate } } };
  }),
}));
const anthropicCreate = jest.fn();
jest.mock('@anthropic-ai/sdk', () => ({ __esModule: true, default: jest.fn().mockImplementation(() => ({ beta: { messages: { create: anthropicCreate } } })) }));

const config = (values: Record<string, unknown>) => ({ get: jest.fn((key: string) => values[key]) }) as never;
const reply = { content: [{ type: 'text', text: 'A bill from Acme for ₹1,200.' }], stop_reason: 'end_turn', usage: { input_tokens: 1500, output_tokens: 30 }, stop_details: null };
const request = (over: Partial<AiConversationRequest> = {}): AiConversationRequest => ({
  model: 'anthropic.claude-opus-5-5',
  system: 'sys',
  maxTokens: 4000,
  history: [],
  userMessage: 'What is this?',
  tools: [],
  executeTool: jest.fn(),
  maxToolRounds: 3,
  operatorNote: 'rules',
  attachments: [
    { kind: 'image', mediaType: 'image/jpeg', data: 'aGk=', name: 'bill.jpg' },
    { kind: 'pdf', mediaType: 'application/pdf', data: 'JVBERg==', name: 'list.pdf' },
  ],
  ...over,
});

describe('selectVisionProvider (AI-3)', () => {
  const anthropic = { name: 'anthropic' } as AiProvider;
  const bedrock = { name: 'bedrock' } as AiProvider;

  it('is off unless chosen, and defaults the model per provider', () => {
    expect(selectVisionProvider(config({}), anthropic, bedrock)).toBeNull();
    expect(selectVisionProvider(config({ AI_VISION_PROVIDER: 'bedrock', NODE_ENV: 'production' }), anthropic, bedrock)).toEqual({ provider: bedrock, model: 'anthropic.claude-opus-5-5' });
    expect(selectVisionProvider(config({ AI_VISION_PROVIDER: 'bedrock', AI_VISION_MODEL: 'anthropic.claude-sonnet-5-5' }), anthropic, bedrock)).toEqual({ provider: bedrock, model: 'anthropic.claude-sonnet-5-5' });
    expect(selectVisionProvider(config({ AI_VISION_PROVIDER: 'anthropic', NODE_ENV: 'development' }), anthropic, bedrock)).toEqual({ provider: anthropic, model: 'claude-opus-5-5' });
  });

  it('uses Anthropic for local testing only: refused in production and staging', () => {
    expect(selectVisionProvider(config({ AI_VISION_PROVIDER: 'anthropic', NODE_ENV: 'production' }), anthropic, bedrock)).toBeNull();
    expect(selectVisionProvider(config({ AI_VISION_PROVIDER: 'anthropic', NODE_ENV: 'staging' }), anthropic, bedrock)).toBeNull();
    expect(selectVisionProvider(config({ AI_VISION_PROVIDER: 'anthropic', NODE_ENV: 'test' }), anthropic, bedrock)?.provider).toBe(anthropic);
  });
});

describe('BedrockProvider (AI-3)', () => {
  beforeEach(() => {
    bedrockCreate.mockReset();
    bedrockOptions.length = 0;
  });

  it('is set up once a region is known, and uses the AWS credential chain (no key from settings)', async () => {
    expect(new BedrockProvider(config({})).isConfigured()).toBe(false);
    await expect(new BedrockProvider(config({})).runConversation(request())).rejects.toThrow(/not configured/);
    const provider = new BedrockProvider(config({ AWS_REGION: 'us-east-1', BEDROCK_REGION: 'ap-south-1' }));
    expect(provider.isConfigured()).toBe(true);
    bedrockCreate.mockResolvedValue(reply);
    await provider.runConversation(request());
    expect(bedrockOptions[0]).toMatchObject({ awsRegion: 'ap-south-1' });
    expect(bedrockOptions[0]).not.toHaveProperty('apiKey');
  });

  it('sends the photo and the PDF before the user’s words, the rules after them, and no server-side fallback', async () => {
    bedrockCreate.mockResolvedValue(reply);
    const result = await new BedrockProvider(config({ BEDROCK_REGION: 'ap-south-1', AI_EFFORT: 'high' })).runConversation(request());
    expect(result).toMatchObject({ text: 'A bill from Acme for ₹1,200.', usage: { inputTokens: 1500, outputTokens: 30 } });
    const params = bedrockCreate.mock.calls[0][0];
    expect(params.model).toBe('anthropic.claude-opus-5-5');
    expect(params.messages[0].content).toEqual([
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'aGk=' } },
      { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'JVBERg==' }, title: 'list.pdf' },
      { type: 'text', text: 'What is this?' },
    ]);
    // The prefixed id is recognised: the operator note goes in as a system message after the user's turn.
    expect(params.messages[1]).toEqual({ role: 'system', content: 'rules' });
    expect(params.output_config).toEqual({ effort: 'high' });
    expect(params).not.toHaveProperty('fallbacks');
    expect(params).not.toHaveProperty('betas');
  });

  it('forces the reply into a JSON schema, with its own effort and time allowance, for one-shot readings', async () => {
    bedrockCreate.mockReset().mockResolvedValue(reply);
    const schema = { type: 'object', properties: { kind: { type: 'string' } }, required: ['kind'], additionalProperties: false };
    await new BedrockProvider(config({ BEDROCK_REGION: 'ap-south-1', AI_EFFORT: 'medium' })).runConversation(
      request({ responseSchema: schema, effort: 'high', timeoutMs: 120_000, operatorNote: undefined }),
    );
    const [params, options] = bedrockCreate.mock.calls[0];
    expect(params.output_config).toEqual({ effort: 'high', format: { type: 'json_schema', schema } });
    expect(options).toEqual({ timeout: 120_000 });
    expect(params).not.toHaveProperty('tools');
  });
});

describe('AnthropicProvider with attachments', () => {
  it('keeps a plain text turn without attachments, and adds blocks with them', async () => {
    anthropicCreate.mockReset().mockResolvedValue(reply);
    const provider = new AnthropicProvider(config({ ANTHROPIC_API_KEY: 'k' }));
    await provider.runConversation(request({ model: 'claude-opus-5-5', attachments: undefined }));
    expect(anthropicCreate.mock.calls[0][0].messages[0].content).toBe('What is this?');
    await provider.runConversation(request({ model: 'claude-opus-5-5' }));
    expect(anthropicCreate.mock.calls[1][0].messages[0].content).toHaveLength(3);
    expect(anthropicCreate.mock.calls[1][0].fallbacks).toBe('default');
  });
});

describe('baseModelId', () => {
  it.each([
    ['anthropic.claude-opus-5-5', 'claude-opus-5-5'],
    ['global.anthropic.claude-fable-5-2', 'claude-fable-5-2'],
    ['us.anthropic.claude-sonnet-5-5', 'claude-sonnet-5-5'],
    ['claude-opus-5-5', 'claude-opus-5-5'],
  ])('%s', (id, base) => expect(baseModelId(id)).toBe(base));
});
