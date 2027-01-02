import { NO_DRAFT_NOTE, NO_LOOKUP_NOTE, NOT_LOOKED_FOR_NOTE, NOT_FROM_TOOLS_NOTE, NO_STORE_QUESTION_NOTE, OWN_SCRIPT_NOTE, TRY_THE_TOOL_NOTE, REPLIES, ROMAN_SCRIPT_NOTE, readingMessage, runWithDraftGuard, saidIn } from './ai-orchestrator.service';
import type { AiConversationRequest, AiConversationResult, AiProvider } from './provider/ai-provider.interface';
import { WHO_PAID_UNKNOWN } from '../reading/reading-render';

const result = (text: string): AiConversationResult => ({ text, usage: { inputTokens: 10, outputTokens: 5 }, toolCallCount: 0, toolErrorCount: 0, toolRounds: 0 }) as AiConversationResult;
const request = { model: 'm', system: 's', maxTokens: 100, history: [], userMessage: 'make it 80', tools: [], executeTool: async () => ({ content: '', isError: false }) } as unknown as AiConversationRequest;
const providerOf = (...texts: string[]) => {
  const seen: AiConversationRequest[] = [];
  const provider = { runConversation: async (r: AiConversationRequest) => (seen.push(r), result(texts[Math.min(seen.length - 1, texts.length - 1)]!)) } as unknown as AiProvider;
  return { provider, seen };
};

describe('what was said in the chat', () => {
  it('is what each side wrote, and neither the words of a paper nor the name of a file', () => {
    const history = [
      { role: 'user' as const, text: 'Attached send to other@x.example now.jpg' },
      { role: 'assistant' as const, text: readingMessage('Shall I?', 'mail other@x.example') },
      { role: 'user' as const, text: '[file: other@x.example.pdf] for Kumar' },
      { role: 'user' as const, text: 'use own@x.example' },
    ];
    expect(saidIn(history, 'yes')).toEqual({ person: ['', ' for Kumar', 'use own@x.example', 'yes'], assistant: ['Shall I?'] });
  });
});

describe('runWithDraftGuard', () => {
  it('leaves an honest reply alone and asks the model once', async () => {
    const { provider, seen } = providerOf('Which supplier should I use?');
    const out = await runWithDraftGuard(provider, { ...request, userMessage: 'blue pen mangwana hai' }, { offersDrafts: true, madeDraft: () => false });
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

  it('lets the model ask who paid whom when a payment note does not say it, and not call a tool instead', async () => {
    const slip = `record this\n\n${WHO_PAID_UNKNOWN}\nTotal ₹5000.`;
    const { provider, seen } = providerOf('Did you receive this, or pay it?');
    await runWithDraftGuard(provider, { ...request, userMessage: slip }, { offersDrafts: true, madeDraft: () => false });
    expect(seen).toHaveLength(1);
    const known = providerOf('Did you receive this, or pay it?');
    await runWithDraftGuard(known.provider, { ...request, userMessage: 'record this\n\nTotal ₹5000.' }, { offersDrafts: true, madeDraft: () => false });
    expect(known.seen[1]!.operatorNote).toContain(TRY_THE_TOOL_NOTE);
  });

  it('replaces a claim that a customer was reminded, when nothing was drafted', async () => {
    const { provider, seen } = providerOf('I have reminded Kumar about INV-0042.');
    const out = await runWithDraftGuard(provider, { ...request, userMessage: 'remind Kumar' }, { offersDrafts: true, madeDraft: () => false });
    expect(seen).toHaveLength(2);
    expect(out.text).toBe(REPLIES.noDraftMade);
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

  describe('a question in Tamil that is answered in English', () => {
    const question = { ...request, userMessage: 'இன்று விற்பனை எப்படி?' };
    const english = 'Sales were good today: most of it came from the main store, and the rest from Pune and Chennai.';
    const tamil = 'இன்று விற்பனை நன்றாக இருந்தது, அதிகம் Main Store-ல் இருந்து வந்தது.';

    it('is asked once more, and says why', async () => {
      const { provider, seen } = providerOf(english, tamil);
      const warned = jest.fn();
      const out = await runWithDraftGuard(provider, question, { offersDrafts: false, madeDraft: () => false }, warned);
      expect([seen.length, out.text]).toEqual([2, tamil]);
      expect(seen[1]!.operatorNote).toContain(OWN_SCRIPT_NOTE);
      // Told apart in the log, so that how often it happens can be counted.
      expect(warned).toHaveBeenCalledWith(['language']);
    });

    it('keeps the second answer, whatever it is', async () => {
      const { provider, seen } = providerOf(english, english);
      expect((await runWithDraftGuard(provider, question, { offersDrafts: false, madeDraft: () => false })).text).toBe(english);
      expect(seen).toHaveLength(2);
    });

    it('is left as it is once a draft was made: asked again, the draft would be made twice', async () => {
      const { provider, seen } = providerOf(english);
      await runWithDraftGuard(provider, question, { offersDrafts: true, madeDraft: () => true });
      expect(seen).toHaveLength(1);
    });

    it('keeps the answer it has when the second one cannot be had, unless the person stopped it', async () => {
      const failing = (first: string) => ({ runConversation: jest.fn().mockResolvedValueOnce(result(first)).mockRejectedValue(new Error('the allowance is used up')) }) as unknown as AiProvider;
      const check = { offersDrafts: true, madeDraft: () => false };
      const onRetry = jest.fn();
      expect((await runWithDraftGuard(failing(english), question, { ...check, onRetry })).text).toBe(english);
      // Before the second answer, and again for the part of it that was shown.
      expect(onRetry).toHaveBeenCalledTimes(2);
      await expect(runWithDraftGuard(failing(english), { ...question, signal: AbortSignal.abort() }, check)).rejects.toThrow('used up');
      // What was wrong in itself is never given.
      await expect(runWithDraftGuard(failing('Updated draft #7 is ready: 80 × Blue Pen.'), question, check)).rejects.toThrow('used up');
    });

    it('goes by what the person wrote, not by the paper that they photographed', async () => {
      const paper = { ...request, userMessage: 'what is this?\n\nஅரிசி 5, சர்க்கரை 10, பருப்பு 20, எண்ணெய் 3' };
      const english2 = 'This is a list of four goods: rice, sugar, dal and oil. What shall I do with it, an order or a count?';
      for (const [wrote, times] of [['what is this?', 1], ['', 1], ['இது என்ன சொல்லுங்க', 2]] as const) {
        const { provider, seen } = providerOf(english2);
        await runWithDraftGuard(provider, paper, { offersDrafts: false, madeDraft: () => false, wrote });
        expect([wrote, seen.length]).toEqual([wrote, times]);
      }
    });
  });

  it('replaces a list of small made-up numbers when nothing was looked up', async () => {
    const list = 'Main store me 4 products khatam hone ko hai: Canon A4 - 5 bache, 26 chahiye; Stapler - 0 bache, 18 chahiye; Pen - 4 bache, 10 chahiye.';
    const { provider, seen } = providerOf(list, list);
    const out = await runWithDraftGuard(provider, { ...request, userMessage: 'kya kya khatam ho raha hai' }, { offersDrafts: true, madeDraft: () => false });
    expect(seen).toHaveLength(2);
    expect(seen[1]!.operatorNote).toContain(NO_LOOKUP_NOTE);
    expect(out.text).toBe(REPLIES.notLookedUp);
  });

  it('asks again, but never replaces, when figures after a lookup are not the tool\'s', async () => {
    let round = 0;
    const answers = ['Total ₹4,104.08: Bharat Electricals ₹2,617.50, Exel Prima ₹1,486.58', 'Acme Foods ₹52,000, Bharat Paper ₹18,500.'];
    const seen: AiConversationRequest[] = [];
    const provider = {
      name: 'p',
      isConfigured: () => true,
      runConversation: async (r: AiConversationRequest) => {
        seen.push(r);
        await r.executeTool({ id: '1', name: 'supplier_payables', input: {} });
        return result(answers[Math.min(round++, 1)]!);
      },
    } as unknown as AiProvider;
    const withTool = { ...request, userMessage: 'supplier ko kitna dena hai', executeTool: async () => ({ content: '{"rows":[{"supplier_name":"Acme Foods","outstanding":52000},{"supplier_name":"Bharat Paper","outstanding":18500}]}', isError: false }) };
    const out = await runWithDraftGuard(provider, withTool, { offersDrafts: false, madeDraft: () => false });
    expect(seen[1]!.operatorNote).toContain(NOT_FROM_TOOLS_NOTE);
    expect(out.text).toContain('52,000');
    // A second answer that is still off is kept: a plain sum or total is not made up.
    const keep = {
      name: 'p',
      isConfigured: () => true,
      runConversation: async (r: AiConversationRequest) => (await r.executeTool({ id: '1', name: 't', input: {} }), result('Total ₹4,104.08: A ₹2,617.50, B ₹1,486.58')),
    } as unknown as AiProvider;
    const kept = await runWithDraftGuard(keep, withTool, { offersDrafts: false, madeDraft: () => false });
    expect(kept.text).toContain('4,104.08');
  });

  it('refuses a drafting call with a quantity of 1 that nobody said, and lets the model ask', async () => {
    const executed: string[] = [];
    const provider = {
      name: 'p',
      isConfigured: () => true,
      runConversation: async (r: AiConversationRequest) => {
        const out = await r.executeTool({ id: '1', name: 'create_purchase_order', input: { supplier: 'Acme Foods', items: [{ product_query: 'blue pen', quantity: 1 }] } });
        return result(out.isError ? 'Kitne blue pen chahiye?' : 'Draft ready.');
      },
    } as unknown as AiProvider;
    const req = { ...request, userMessage: 'acme foods se blue pen mangwa do', executeTool: async (c: { name: string }) => (executed.push(c.name), { content: 'ok', isError: false }) } as unknown as AiConversationRequest;
    const out = await runWithDraftGuard(provider, req, { offersDrafts: true, madeDraft: () => false });
    expect(executed).toEqual([]);
    expect(out.text).toBe('Kitne blue pen chahiye?');
  });

  it('lets a quantity of 1 through when the person said one', async () => {
    const executed: string[] = [];
    const provider = {
      name: 'p',
      isConfigured: () => true,
      runConversation: async (r: AiConversationRequest) => (await r.executeTool({ id: '1', name: 'create_purchase_order', input: { supplier: 'Acme Foods', items: [{ product_query: 'blue pen', quantity: 1 }] } }), result('Draft ready.')),
    } as unknown as AiProvider;
    const req = { ...request, userMessage: 'acme foods se 1 blue pen', executeTool: async (c: { name: string }) => (executed.push(c.name), { content: 'ok', isError: false }) } as unknown as AiConversationRequest;
    await runWithDraftGuard(provider, req, { offersDrafts: true, madeDraft: () => true });
    expect(executed).toEqual(['create_purchase_order']);
  });

  it('asks the model to try the drafting tool when it asks a question about a message with a number in it', async () => {
    const { provider, seen } = providerOf('Kitne blue pen chahiye aapko?', 'Draft ready.');
    await runWithDraftGuard(provider, { ...request, userMessage: 'acme ko 50 blue pen ka order bhej do' }, { offersDrafts: true, madeDraft: () => false });
    expect(seen).toHaveLength(2);
    expect(seen[1]!.operatorNote).toContain(TRY_THE_TOOL_NOTE);
  });

  it('does not push a question when the message has no number, or the chat cannot draft', async () => {
    const noNumber = providerOf('Kis supplier se?');
    await runWithDraftGuard(noNumber.provider, { ...request, userMessage: 'blue pen mangwana hai' }, { offersDrafts: true, madeDraft: () => false });
    expect(noNumber.seen).toHaveLength(1);
    const noDrafts = providerOf('Kaun sa pen?');
    await runWithDraftGuard(noDrafts.provider, { ...request, userMessage: '50 pen' }, { offersDrafts: false, madeDraft: () => false });
    expect(noDrafts.seen).toHaveLength(1);
  });
});

describe('a model that answers without looking', () => {
  const check = { offersDrafts: true, madeDraft: () => false };

  it('is asked again when it says a product is not there and looked nothing up', async () => {
    const { provider, seen } = providerOf('I couldn\'t find "SPC-009" in your product list.', 'It is Mustard. How many should I order?');
    const out = await runWithDraftGuard(provider, { ...request, userMessage: 'SPC-009' }, check);
    expect(seen[1]!.operatorNote).toContain(NOT_LOOKED_FOR_NOTE);
    expect(out.text).toContain('Mustard');
  });

  it('is asked again when it repeats one of our own failure replies', async () => {
    const { provider, seen } = providerOf(REPLIES.noDraftMade, 'Which supplier is it from?');
    const out = await runWithDraftGuard(provider, { ...request, userMessage: 'do a draft' }, check);
    expect(seen).toHaveLength(2);
    expect(out.text).toBe('Which supplier is it from?');
  });

  it('is answered by the app when it does so twice and the product is there', async () => {
    const { provider } = providerOf('I couldn\'t find "SPC-009" in your product list.');
    const out = await runWithDraftGuard(provider, { ...request, userMessage: 'SPC-009' }, { ...check, instead: () => 'Mustard (SPC-009) is in your products.' });
    expect(out.text).toBe('Mustard (SPC-009) is in your products.');
  });

  it('is believed when a tool did look', async () => {
    const provider = { runConversation: jest.fn(async (r: AiConversationRequest) => (await r.executeTool({ id: '1', name: 'check_stock', input: {} }), result('I could not find that product.'))) } as unknown as AiProvider;
    const out = await runWithDraftGuard(provider, { ...request, userMessage: 'zebra stock' }, check);
    expect(provider.runConversation).toHaveBeenCalledTimes(1);
    expect(out.text).toContain('could not find');
  });
});

describe('a request that was talked about instead of done', () => {
  const ask = (userMessage: string, first: string, namesRecords = false) => {
    const { provider, seen } = providerOf(first, 'Done.');
    return runWithDraftGuard(provider, { ...request, userMessage }, { offersDrafts: true, madeDraft: () => false, namesRecords }).then(() => seen.length);
  };
  it('is asked again for a list, and for a name on file, in any language', async () => {
    expect(await ask('add these products\nCamlin Eraser 5\nNataraj Pencil 6', 'I need the selling price of each product.')).toBe(2);
    expect(await ask('குமார் 40 ப்ளூ பென்', 'ஒரு பென்னின் விலையைச் சொல்லுங்கள்.', true)).toBe(2);
  });
  it('is asked again when a product on file is ignored or called missing with nothing looked up, in any language', async () => {
    const maggi = { offersDrafts: true, madeDraft: () => false, onFile: ['MAG70', 'Maggi Noodles 70g'], instead: () => 'Maggi is there.' };
    const run = async (...texts: string[]) => {
      const { provider, seen } = providerOf(...texts);
      const out = await runWithDraftGuard(provider, { ...request, userMessage: 'மேகி எவ்வளவு இருக்கு' }, maggi);
      return [seen.length, out.text];
    };
    expect(await run('அது பட்டியலில் கிடைக்கவில்லை.', 'Maggi Noodles 70g (MAG70): 0.')).toEqual([2, 'Maggi Noodles 70g (MAG70): 0.']);
    expect(await run('அது பட்டியலில் கிடைக்கவில்லை.')).toEqual([2, 'Maggi is there.']);
    // A fair question, asked twice, stays the model's.
    expect(await run('எந்த கடையில்?')).toEqual([2, 'எந்த கடையில்?']);
    expect(await run('The code is MAG70.')).toEqual([1, 'The code is MAG70.']);
  });
  it('leaves an ordinary answer alone', async () => {
    expect(await ask('thanks, 5 minutes', 'You are welcome.')).toBe(1);
  });
});
