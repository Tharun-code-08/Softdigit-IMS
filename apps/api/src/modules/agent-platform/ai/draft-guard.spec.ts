import { NO_DRAFT_NOTE, NO_LOOKUP_NOTE, NO_STORE_QUESTION_NOTE, REPLIES, ROMAN_SCRIPT_NOTE, runWithDraftGuard } from './ai-orchestrator.service';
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

  it('asks again, in Hindi too, when a draft is claimed and no tool ran', async () => {
    const { provider, seen } = providerOf('Acme Foods के लिए ड्राफ्ट तैयार है, 24 ब्लू पेन।', 'Kitne blue pen chahiye?');
    const out = await runWithDraftGuard(provider, { ...request, userMessage: 'acme se 2 dozen blue pen' }, { offersDrafts: true, madeDraft: () => false });
    expect(seen).toHaveLength(2);
    expect(seen[1]!.operatorNote).toContain(NO_DRAFT_NOTE);
    expect(out.text).toBe('Kitne blue pen chahiye?');
  });

  it('asks again when figures are stated and no tool ran, and says so plainly if it is made up twice', async () => {
    const { provider, seen } = providerOf('Aaj ₹58,650 ki sales hui.', 'Kal ₹58,650 ki sales hui.');
    const out = await runWithDraftGuard(provider, { ...request, userMessage: 'kal kitna maal bika' }, { offersDrafts: false, madeDraft: () => false });
    expect(seen).toHaveLength(2);
    expect(seen[1]!.operatorNote).toContain(NO_LOOKUP_NOTE);
    expect(out.text).toBe(REPLIES.notLookedUp);
  });

  it('keeps figures when a tool ran, when they are in the chat already, or when a photo came with the turn', async () => {
    const lookedUp = { name: 'p', isConfigured: () => true, runConversation: async (r: AiConversationRequest) => (await r.executeTool({ id: '1', name: 'sales_overview', input: {} }), result('Kal ₹36,000 ki sales hui.')) } as unknown as AiProvider;
    expect((await runWithDraftGuard(lookedUp, request, { offersDrafts: false, madeDraft: () => false })).text).toContain('36,000');
    const inChat = providerOf('Kal ₹36,000 ki sales hui.');
    await runWithDraftGuard(inChat.provider, { ...request, history: [{ role: 'assistant', text: 'Sales: ₹36000' }] as never }, { offersDrafts: false, madeDraft: () => false });
    expect(inChat.seen).toHaveLength(1);
    const photo = providerOf('Bill total ₹58,650.');
    await runWithDraftGuard(photo.provider, { ...request, attachments: [{}] as never }, { offersDrafts: false, madeDraft: () => false });
    expect(photo.seen).toHaveLength(1);
  });

  it('asks once more, with the script note, when the person wrote in English letters and the reply came back in Devanagari', async () => {
    const { provider, seen } = providerOf('आज की बिक्री ₹36,000 है और 12 ऑर्डर हुए।', 'Aaj ki sales ₹36,000 hai.');
    const out = await runWithDraftGuard(provider, { ...request, userMessage: 'aaj ki sales kitni hui', history: [{ role: 'assistant', text: '₹36,000' }] as never }, { offersDrafts: false, madeDraft: () => false });
    expect(seen[1]!.operatorNote).toContain(ROMAN_SCRIPT_NOTE);
    expect(out.text).toBe('Aaj ki sales ₹36,000 hai.');
  });
});
