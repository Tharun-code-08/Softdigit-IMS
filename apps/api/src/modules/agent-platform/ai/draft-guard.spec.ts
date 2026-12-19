import { NO_DRAFT_NOTE, NO_STORE_QUESTION_NOTE, REPLIES, runWithDraftGuard } from './ai-orchestrator.service';
import type { AiConversationRequest, AiConversationResult, AiProvider } from './provider/ai-provider.interface';

const result = (text: string): AiConversationResult => ({ text, usage: { inputTokens: 10, outputTokens: 5 }, toolCallCount: 0, toolErrorCount: 0, toolRounds: 0 }) as AiConversationResult;
const request = { model: 'm', system: 's', maxTokens: 100, history: [], userMessage: 'make it 80', tools: [], executeTool: async () => ({ content: '', isError: false }) } as unknown as AiConversationRequest;
const providerOf = (...texts: string[]) => {
  const seen: AiConversationRequest[] = [];
  const provider = { runConversation: async (r: AiConversationRequest) => (seen.push(r), result(texts[Math.min(seen.length - 1, texts.length - 1)]!)) } as unknown as AiProvider;
  return { provider, seen };
};

describe('runWithDraftGuard', () => {
  it('leaves an honest reply alone and asks the model once', async () => {
    const { provider, seen } = providerOf('Which supplier should I use?');
    const out = await runWithDraftGuard(provider, request, { offersDrafts: true, madeDraft: () => false });
    expect(out.text).toBe('Which supplier should I use?');
    expect(seen).toHaveLength(1);
  });

  it('leaves a reply alone when a drafting tool ran', async () => {
    const { provider, seen } = providerOf('Updated draft #7 is ready: 80 × Blue Pen.');
    const out = await runWithDraftGuard(provider, request, { offersDrafts: true, madeDraft: () => true });
    expect(out.text).toContain('Updated draft #7');
    expect(seen).toHaveLength(1);
  });

  it('asks again with the note when a draft is claimed but no tool ran, and keeps the honest second answer', async () => {
    const { provider, seen } = providerOf('Updated draft #7 is ready: 80 × Blue Pen.', 'Which supplier is this for?');
    let retried = false;
    const out = await runWithDraftGuard(provider, request, { offersDrafts: true, madeDraft: () => false, onRetry: () => (retried = true) });
    expect(out.text).toBe('Which supplier is this for?');
    expect(seen).toHaveLength(2);
    expect(seen[1]!.operatorNote).toContain(NO_DRAFT_NOTE);
    expect(retried).toBe(true);
    expect(out.usage.inputTokens).toBe(20);
  });

  it('replaces the reply with the plain truth when the model claims a draft twice', async () => {
    const { provider } = providerOf('Updated draft #7 is ready: 80 × Blue Pen.', 'I have updated the draft with 80 pens. Approve or cancel.');
    const out = await runWithDraftGuard(provider, request, { offersDrafts: true, madeDraft: () => false });
    expect(out.text).toBe(REPLIES.noDraftMade);
  });

  it('does not check a chat that cannot draft', async () => {
    const { provider, seen } = providerOf('Updated draft #7 is ready.');
    await runWithDraftGuard(provider, request, { offersDrafts: false, madeDraft: () => false });
    expect(seen).toHaveLength(1);
  });

  it('asks again with the store note when the model asks which warehouse before trying the tool', async () => {
    const { provider, seen } = providerOf('Which warehouse should I write them off from?', 'Write-off draft is with you to approve.');
    const out = await runWithDraftGuard(provider, request, { offersDrafts: true, madeDraft: () => false });
    expect(seen).toHaveLength(2);
    expect(seen[1]!.operatorNote).toContain(NO_STORE_QUESTION_NOTE);
    expect(out.text).toContain('Write-off draft');
  });

  it('does not ask again about a store question once a drafting tool ran', async () => {
    const { provider, seen } = providerOf('Which warehouse do you mean?');
    await runWithDraftGuard(provider, request, { offersDrafts: true, madeDraft: () => true });
    expect(seen).toHaveLength(1);
  });
});
