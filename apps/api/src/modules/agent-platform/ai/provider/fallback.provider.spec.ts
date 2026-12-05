import { TurnBudgetExceeded, type AiCallUsage, type AiConversationRequest, type AiConversationResult, type AiProvider } from './ai-provider.interface';
import { selectAiProvider } from './ai-provider.factory';
import { FallbackAiProvider } from './fallback.provider';

const answer = (text: string): AiConversationResult => ({
  text,
  usage: { inputTokens: 10, outputTokens: 5 },
  toolCallCount: 0,
  toolErrorCount: 0,
  toolRounds: 0,
  stopReason: 'stop',
});

function provider(name: string, run: AiProvider['runConversation'], configured = true): jest.Mocked<AiProvider> {
  return { name, isConfigured: jest.fn(() => configured), runConversation: jest.fn(run) };
}

function request(overrides: Partial<AiConversationRequest> = {}): AiConversationRequest {
  return {
    model: 'main-model',
    system: 'system',
    maxTokens: 500,
    history: [],
    userMessage: 'How many units of ABC-1?',
    tools: [],
    executeTool: jest.fn(async () => ({ content: '37' })),
    maxToolRounds: 3,
    ...overrides,
  };
}

const used = (req: AiConversationRequest, provider: string): void =>
  req.onUsage?.({ model: req.model, provider, attempt: 1, round: 0, inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0, estimated: false });

describe('FallbackAiProvider', () => {
  it('answers with the backup first while the platform switch prefers it, and with the main provider again after', async () => {
    const main = provider('openai', async () => answer('from main'));
    const backup = provider('anthropic', async () => answer('from backup'));
    let prefer = true;
    const fallback = new FallbackAiProvider(main, backup, 'backup-model', () => prefer);

    expect((await fallback.runConversation(request())).text).toBe('from backup');
    expect(main.runConversation).not.toHaveBeenCalled();
    prefer = false;
    expect((await fallback.runConversation(request())).text).toBe('from main');
  });

  it('keeps the main provider when the switch prefers a backup that has no key', async () => {
    const main = provider('openai', async () => answer('from main'));
    const backup = provider('anthropic', async () => answer('from backup'), false);
    expect((await new FallbackAiProvider(main, backup, 'backup-model', () => true).runConversation(request())).text).toBe('from main');
  });

  it('bills both attempts: the main provider’s calls before it failed, and the backup’s as attempt 2', async () => {
    const main = provider('openai', async (req) => {
      used(req, 'openai');
      throw new Error('DeepSeek request failed (503): unavailable');
    });
    const backup = provider('anthropic', async (req) => {
      used(req, 'anthropic');
      return answer('from backup');
    });
    const calls: AiCallUsage[] = [];

    await new FallbackAiProvider(main, backup, 'backup-model').runConversation(request({ onUsage: (u) => calls.push(u) }));

    expect(calls.map((c) => [c.provider, c.model, c.attempt])).toEqual([
      ['openai', 'main-model', 1],
      ['anthropic', 'backup-model', 2],
    ]);
  });

  it('does not hand a turn stopped for its allowance to the backup', async () => {
    const main = provider('openai', async () => {
      throw new TurnBudgetExceeded();
    });
    const backup = provider('anthropic', async () => answer('from backup'));

    await expect(new FallbackAiProvider(main, backup, 'backup-model').runConversation(request())).rejects.toBeInstanceOf(TurnBudgetExceeded);
    expect(backup.runConversation).not.toHaveBeenCalled();
  });

  it('answers with the main provider and leaves the backup alone', async () => {
    const main = provider('openai', async () => answer('from main'));
    const backup = provider('anthropic', async () => answer('from backup'));

    const result = await new FallbackAiProvider(main, backup, 'backup-model').runConversation(request());

    expect(result.text).toBe('from main');
    expect(result.model).toBeUndefined();
    expect(backup.runConversation).not.toHaveBeenCalled();
  });

  it('answers with the backup, on its own model, when the main provider fails before any tool ran', async () => {
    const main = provider('openai', async () => {
      throw new Error('DeepSeek request failed (503): unavailable');
    });
    const backup = provider('anthropic', async () => answer('from backup'));

    const result = await new FallbackAiProvider(main, backup, 'backup-model').runConversation(request());

    expect(result.text).toBe('from backup');
    expect(result.model).toBe('backup-model');
    expect(backup.runConversation).toHaveBeenCalledWith(expect.objectContaining({ model: 'backup-model', userMessage: 'How many units of ABC-1?' }));
  });

  it('does not replay a turn whose tools already ran', async () => {
    const executeTool = jest.fn(async () => ({ content: 'draft created' }));
    const main = provider('openai', async (req) => {
      await req.executeTool({ id: 'call-1', name: 'create_draft', input: {} });
      throw new Error('DeepSeek request failed (500): second round');
    });
    const backup = provider('anthropic', async () => answer('from backup'));

    await expect(new FallbackAiProvider(main, backup, 'backup-model').runConversation(request({ executeTool }))).rejects.toThrow('second round');

    expect(executeTool).toHaveBeenCalledTimes(1);
    expect(backup.runConversation).not.toHaveBeenCalled();
  });

  it('keeps the main error when the backup has no key', async () => {
    const main = provider('openai', async () => {
      throw new Error('main is down');
    });
    const backup = provider('anthropic', async () => answer('from backup'), false);

    await expect(new FallbackAiProvider(main, backup, 'backup-model').runConversation(request())).rejects.toThrow('main is down');
    expect(backup.runConversation).not.toHaveBeenCalled();
  });

  it('goes straight to the backup when the main provider has no key', async () => {
    const main = provider('openai', async () => answer('from main'), false);
    const backup = provider('anthropic', async () => answer('from backup'));
    const both = new FallbackAiProvider(main, backup, 'backup-model');

    expect(both.isConfigured()).toBe(true);
    expect((await both.runConversation(request())).model).toBe('backup-model');
    expect(main.runConversation).not.toHaveBeenCalled();
  });
});

describe('selectAiProvider', () => {
  const openAiCompatible = provider('deepseek', async () => answer('main'));
  const anthropic = provider('anthropic', async () => answer('backup'));
  const pick = (env: Record<string, string>) =>
    selectAiProvider({ get: ((key: string) => env[key]) as never }, openAiCompatible, anthropic);

  it('returns the provider named by AI_PROVIDER, DeepSeek by default', () => {
    expect(pick({})).toBe(openAiCompatible);
    expect(pick({ AI_PROVIDER: 'openai' })).toBe(openAiCompatible);
    expect(pick({ AI_PROVIDER: 'anthropic' })).toBe(anthropic);
    expect(() => pick({ AI_PROVIDER: 'nope' })).toThrow('no registered implementation');
  });

  it('adds the Claude backup only with its own key and a model', () => {
    const env = { AI_PROVIDER: 'openai', AI_API_KEY: 'main-key', AI_FALLBACK_PROVIDER: 'anthropic' };

    expect(pick(env)).toBe(openAiCompatible);
    expect(pick({ ...env, AI_FALLBACK_MODEL: 'claude-sonnet-5-5' })).toBe(openAiCompatible);
    expect(pick({ ...env, ANTHROPIC_API_KEY: 'sk-ant-test' })).toBe(openAiCompatible);

    const both = pick({ ...env, ANTHROPIC_API_KEY: 'sk-ant-test', AI_FALLBACK_MODEL: 'claude-sonnet-5-5' });
    expect(both).toBeInstanceOf(FallbackAiProvider);
    expect(both.name).toBe('deepseek+anthropic');
  });

  it('ignores a Claude backup for a Claude main provider and rejects an unknown backup', () => {
    const env = { ANTHROPIC_API_KEY: 'sk-ant-test', AI_FALLBACK_MODEL: 'claude-sonnet-5-5' };

    expect(pick({ ...env, AI_PROVIDER: 'anthropic', AI_FALLBACK_PROVIDER: 'anthropic' })).toBe(anthropic);
    expect(() => pick({ ...env, AI_FALLBACK_PROVIDER: 'gemini' })).toThrow('no registered implementation');
  });
});
