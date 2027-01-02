import { type TurnCheck, NO_DRAFT_NOTE, NO_LOOKUP_NOTE, NOT_LOOKED_FOR_NOTE, NOT_FROM_TOOLS_NOTE, NO_STORE_QUESTION_NOTE, OWN_SCRIPT_NOTE, TRY_THE_TOOL_NOTE, REPLIES, ROMAN_SCRIPT_NOTE, readingMessage, runWithDraftGuard, saidIn } from './ai-orchestrator.service';
import type { AiConversationRequest, AiConversationResult, AiProvider } from './provider/ai-provider.interface';
import { WHO_PAID_UNKNOWN } from '../reading/reading-render';
import { LEFT_OUT, isFailedReply } from './reply-guard';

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
    const out = await runWithDraftGuard(provider, request, { offersDrafts: true, madeDraft: () => seen.length > 1 });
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
    const out = await runWithDraftGuard(provider, { ...request, userMessage: 'aaj ki sales kitni hui', history: [{ role: 'assistant', text: 'Aaj: ₹36,000' }] as never }, { offersDrafts: false, madeDraft: () => false });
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

  it('asks again when figures after a lookup are not the tool\'s, and replaces an answer that is made of such figures', async () => {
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
    const always = (text: string) => ({ name: 'p', isConfigured: () => true, runConversation: jest.fn(async (r: AiConversationRequest) => (await r.executeTool({ id: '1', name: 't', input: {} }), result(text))) }) as unknown as AiProvider;
    const madeUp = await runWithDraftGuard(always('Total ₹4,104.08: A ₹2,617.50, B ₹1,486.58'), withTool, { offersDrafts: false, madeDraft: () => false });
    expect(madeUp.text).toBe(REPLIES.notLookedUp);
    // A sum, a difference and how many there are were worked out, not made up: not even asked about.
    for (const text of ['We owe ₹70,500 to 2 suppliers.', 'Acme Foods is owed ₹33,500 more than Bharat Paper.']) {
      const provider = always(text);
      expect((await runWithDraftGuard(provider, withTool, { offersDrafts: false, madeDraft: () => false })).text).toBe(text);
      expect(provider.runConversation).toHaveBeenCalledTimes(1);
    }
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
    expect(await run('அது பட்டியலில் கிடைக்கவில்லை.', 'The code is MAG70.')).toEqual([2, 'The code is MAG70.']);
    // A stock figure that nobody looked up is no answer, and 0 is one.
    expect(await run('அது பட்டியலில் கிடைக்கவில்லை.', 'Maggi Noodles 70g (MAG70): 0.')).toEqual([2, expect.stringContaining('I could not look that up')]);
    expect(await run('அது பட்டியலில் கிடைக்கவில்லை.')).toEqual([2, 'Maggi is there.']);
    // A fair question, asked twice, stays the model's.
    expect(await run('எந்த கடையில்?')).toEqual([2, 'எந்த கடையில்?']);
    expect(await run('அதன் குறியீடு MAG70.')).toEqual([1, 'அதன் குறியீடு MAG70.']);
    // In English, to a question in Tamil, it is asked for once more in Tamil.
    expect(await run('The code is MAG70.')).toEqual([2, 'The code is MAG70.']);
  });
  it('leaves an ordinary answer alone', async () => {
    expect(await ask('thanks, 5 minutes', 'You are welcome.')).toBe(1);
  });
});

/** A turn after an answer about Chennai. The prompt's own rules hold numbers too, and none of them is an answer. */
describe('a follow-up about something else', () => {
  const history = [
    { role: 'user', text: 'What is low on stock in Chennai?' },
    { role: 'assistant', text: 'In Chennai, **Blue Pen** is low: 4 left, minimum 20.' },
  ] as never;
  const rules = 'Numbers: ek 1, do 2, teen 3, das 10, bees 20. A dozen is 12.';
  const shops = async () => ['Pune'];
  const run = async (userMessage: string, texts: string[], over: Partial<TurnCheck> = {}) => {
    const { provider, seen } = providerOf(...texts);
    const warned: string[][] = [];
    const out = await runWithDraftGuard(provider, { ...request, system: rules, history, userMessage }, { offersDrafts: true, madeDraft: () => false, facts: '', ...over }, (kinds) => warned.push(kinds));
    return { text: out.text, asked: seen.length, note: seen[1]?.operatorNote ?? '', kinds: warned[0] ?? [] };
  };

  it.each([
    ['And for Pune?', 'In Pune, **Blue Pen** is low: 2 left, minimum 20.'],
    ['aur pune mein?', 'Pune me Blue Pen 2 bache hain, minimum 20.'],
    ['और पुणे में?', 'पुणे में ब्लू पेन के 2 पीस बचे हैं।'],
    ['புனேவில்?', 'புனேவில் Blue Pen 2 இருக்கிறது.'],
  ])('never gets a figure that nobody looked up: %s', async (message, madeUp) => {
    const twice = await run(message, [madeUp], { shops });
    expect(twice).toMatchObject({ asked: 2, text: REPLIES.notLookedUp });
    expect(twice.kinds).toEqual(expect.arrayContaining(['changed', 'invented']));
    // Also where no shop is known to be meant: a 2 in the rules of the prompt is no answer.
    expect((await run(message, [madeUp])).text).toBe(REPLIES.notLookedUp);
  });

  it('nor the figures of the answer before it', async () => {
    const copied = await run('And for Pune?', ['In Pune, Blue Pen is low: 4 left, minimum 20.'], { shops });
    expect(copied).toMatchObject({ asked: 2, text: REPLIES.notLookedUp, kinds: ['changed'] });
    expect(copied.note).toContain('asks about "Pune" (a shop)');
  });

  it('gets what was looked up when the model is asked once more', async () => {
    let round = 0;
    const provider = {
      runConversation: jest.fn(async (r: AiConversationRequest) => {
        round += 1;
        if (round === 1) return result('In Pune, Blue Pen is low: 2 left, minimum 20.');
        await r.executeTool({ id: '1', name: 'low_stock', input: {} });
        return { ...result('In Pune, Steel Ruler is low: 3 left, minimum 10.'), toolCallCount: 1 };
      }),
    } as unknown as AiProvider;
    const withTool = { ...request, system: rules, history, userMessage: 'And for Pune?', executeTool: async () => ({ content: '[{"description":"Steel Ruler","currentStock":3,"minStockLevel":10}]', isError: false }) } as unknown as AiConversationRequest;
    expect((await runWithDraftGuard(provider, withTool, { offersDrafts: true, madeDraft: () => false, facts: '', shops })).text).toContain('Steel Ruler');
  });

  it.each([
    ['And for Pune?', 'Nothing is low in Pune.'],
    ['And for Pune?', 'The same as Chennai.'],
    ['aur pune mein?', 'Pune mein kuch kam nahi hai.'],
    ['और पुणे में?', 'पुणे में कोई सामान कम नहीं है।'],
    ['புனேவில்?', 'புனேவில் எதுவும் குறைவாக இல்லை.'],
  ])('nor that there is nothing, or the same: %s %s', async (message, reply) => {
    expect(await run(message, [reply], { shops })).toMatchObject({ asked: 2, text: REPLIES.notLookedUp });
  });

  it('may be told that it cannot be seen, or be taken note of', async () => {
    expect((await run('And for Pune?', ['You have no right to open that shop.'], { shops })).text).toContain('no right');
    expect(await run('ok, will tell Kumar', ['Good!'], { people: ['Kumar Traders'] })).toMatchObject({ asked: 1, text: 'Good!' });
  });

  it('is asked about when a look was made, and only the figures of the answer before it came back', async () => {
    for (const found of ['[]', '[{"description":"Steel Ruler","currentStock":2,"minStockLevel":10}]']) {
      const reply = 'In Pune, Blue Pen is low: 4 left, minimum 20.';
      const provider = { runConversation: jest.fn(async (r: AiConversationRequest) => (await r.executeTool({ id: '1', name: 'low_stock', input: {} }), { ...result(reply), toolCallCount: 1 })) };
      const looked = { ...request, system: rules, history, userMessage: 'And for Pune?', executeTool: async () => ({ content: found, isError: false }) } as unknown as AiConversationRequest;
      // Not replaced: "nothing is low in Pune, Chennai still has 4 left" has such figures too.
      expect((await runWithDraftGuard(provider as unknown as AiProvider, looked, { offersDrafts: true, madeDraft: () => false, facts: '', shops })).text).toBe(reply);
      expect(provider.runConversation).toHaveBeenCalledTimes(2);
      expect(provider.runConversation.mock.calls[1]![0].operatorNote).toContain(NOT_FROM_TOOLS_NOTE);
    }
  });

  it.each<[string, string, string]>([
    ['price of 2 dozen blue pens?', '2 dozen Blue Pens: ₹204.', '- PEN01 = Blue Pen (PCS, buys ₹6.25, sells ₹8.5)'],
    ['blue pen mein kitna munafa?', 'Blue Pen par ₹2.25 ka munafa.', '- PEN01 = Blue Pen (PCS, buys ₹6.25, sells ₹8.5)'],
    ['what would 80 cost?', '80 at ₹25 is ₹2,000.', '- 50 × Blue Pen @ ₹25'],
  ])('may be worked out from the prices that the app gave: %s', async (message, reply, facts) => {
    expect((await run(message, [reply], { facts })).text).toBe(reply);
    expect((await run(message, [reply.replace(/₹[\d.,]*\d/g, '₹777')], { facts })).text).toBe(REPLIES.notLookedUp);
  });

  it('leaves the sum of a photographed list as it is', async () => {
    const reply = 'It is a list: 2 items, 340 pcs in all.';
    expect((await run('Here is a photo.\n1. Pen 120 pcs\n2. Ruler 220 pcs', [reply], { wrote: '' })).text).toBe(reply);
  });

  it('does not take a failed look, or a list of the shops, for an answer', async () => {
    for (const [name, isError] of [['low_stock', true], ['warehouses', false]] as const) {
      const provider = { runConversation: async (r: AiConversationRequest) => (await r.executeTool({ id: '1', name, input: {} }), { ...result('In Pune: 2 left.'), toolCallCount: 1 }) } as unknown as AiProvider;
      const tried = { ...request, system: rules, history, userMessage: 'And for Pune?', executeTool: async () => ({ content: '[{"shopName":"Pune"}]', isError }) } as unknown as AiConversationRequest;
      expect((await runWithDraftGuard(provider, tried, { offersDrafts: true, madeDraft: () => false, facts: '', shops })).text).toBe(REPLIES.notLookedUp);
    }
  });

  it.each([
    ['ok thanks', 'You are welcome!'],
    ['धन्यवाद', 'आपका स्वागत है!'],
    ['நன்றி', 'நன்றி!'],
    ['how many are left again?', 'Blue Pen: 4 left, minimum 20.'],
    ['what is 4 and 20 together?', 'Together 24 pcs.'],
    ['sabse kam kya hai?', 'Blue Pen, 4 bache hain.'],
  ])('leaves one that goes on with the same alone: %s', async (message, reply) => {
    expect(await run(message, [reply], { shops: async () => [] })).toMatchObject({ asked: 1, text: reply });
  });

  it('takes figures from the message, the draft and what the app knows of the business', async () => {
    expect((await run('Kumar paid 5000', ['Record the ₹5,000 from Kumar in the app, under Payments.'], { people: ['Kumar Traders'] })).text).toContain('5,000');
    expect((await run('ok', ['That order has 50 pcs.'], { facts: '- 50 × Blue Pen' })).asked).toBe(1);
  });
});

describe('a second question that has to end in a look', () => {
  const turns = (question: string, answer: string) => [{ role: 'user', text: question }, { role: 'assistant', text: answer }] as never;
  const tools = ['low_stock', 'sales_overview', 'customer_dues'].map((name) => ({ name, description: '', inputSchema: {} }));
  const ask = async (history: never, userMessage: string, reply: string, check: Partial<TurnCheck> = {}) => {
    const { provider, seen } = providerOf(reply);
    await runWithDraftGuard(provider, { ...request, system: "Today's date: 2027-01-02.", tools, history, userMessage }, { offersDrafts: true, madeDraft: () => false, facts: '', ...check });
    return seen;
  };

  it('has to use a tool, the first has not, and the note says which and for what', async () => {
    const dues = turns('Asha Stores ka kitna baaki hai?', 'Asha Stores ka ₹52,000 baaki hai.');
    const sales = turns('इस महीने की बिक्री कितनी है?', 'इस महीने की बिक्री ₹2,10,000 है, 31 ऑर्डर।');
    const low = [...turns('What is low on stock in Chennai?', 'In Chennai, Blue Pen is low: 4 left, minimum 20.') as unknown[], ...turns('And for Pune?', 'In Pune, Steel Ruler is low: 2 left, minimum 10.') as unknown[]] as never;
    for (const [seen, tool, subject] of [
      [await ask(dues, 'aur Kumar ka?', 'Kumar ka ₹52,000 baaki hai.', { people: ['Kumar Traders'] }), 'customer_dues', '"Kumar Traders" (a customer or supplier on file)'],
      [await ask(sales, 'और पिछले महीने?', 'पिछले महीने की बिक्री ₹3,65,000 थी।'), 'sales_overview', 'last month (2026-12-01 to 2026-12-31)'],
      [await ask(low, 'And Chennai now?', 'In Chennai, Blue Pen is low: 4 left, minimum 20.', { shops: async () => ['Chennai'] }), 'low_stock', '"Chennai" (a shop)'],
    ] as Array<[AiConversationRequest[], string, string]>) {
      expect(seen.map((one) => one.mustUseTool)).toEqual([undefined, true]);
      expect(seen[1]!.operatorNote).toContain(`for ${subject}: call ${tool} now`);
    }
  });

  it('also where a figure was made up, a product was not looked for, or the record of the page was not opened', async () => {
    const none = [] as never;
    expect((await ask(none, 'kal kitna maal bika', 'Kal ₹58,650 ki sales hui.'))[1]!.mustUseTool).toBe(true);
    expect((await ask(none, 'SPC-009', 'I couldn\'t find "SPC-009" in your product list.'))[1]!.mustUseTool).toBe(true);
    expect((await ask(none, 'isme kitna baaki hai?', 'Aap kis order ke baare mein puch rahe hain?', { record: 'One purchase order (kind purchase-order, id 42).' }))[1]!.mustUseTool).toBe(true);
  });

  it('but not where only the script or a draft was wrong', async () => {
    const none = [] as never;
    for (const [message, reply] of [
      ['aaj kaisa raha', 'आज का दिन बहुत अच्छा रहा, सब ठीक है।'],
      ['order blue pen', 'The draft is ready to review.'],
      ['acme ko 50 blue pen ka order bhej do', 'Kis store ke liye chahiye?'],
      ['acme ko 50 blue pen ka order bhej do', 'Aapko kaun sa rang chahiye?'],
    ] as const) {
      const seen = await ask(none, message, reply);
      expect([message, reply, seen.length, seen[1]!.mustUseTool]).toEqual([message, reply, 2, undefined]);
    }
  });
});

/** What was looked up, and right answers that were worked out from it: none of them costs a second question. */
describe('figures worked out from what was looked up', () => {
  const low = [{ name: 'Blue Pen', stock: 4, minimum: 20 }, { name: 'Steel Ruler', stock: 2, minimum: 10 }, { name: 'Stapler', stock: 0, minimum: 15 }];
  const days = [9200, 11850, 0, 15400, 8700, 12300, 10100, 9900, 14250, 7600, 13100, 8800, 10400, 12050].map((value, i) => ({ date: `2026-12-${String(i + 1).padStart(2, '0')}`, value }));
  const bills = [['INV-42', 'Kumar', 18400, '2026-11-28'], ['INV-51', 'Asha', 12600, '2026-12-20'], ['INV-52', 'Asha', 7350, '2026-12-25']].map(([number, customer, owed, dueDate]) => ({ number, customer, owed, dueDate }));
  const sales = { count: 31, value: 118400 };
  const ask = async (found: unknown, text: string) => {
    const provider = { runConversation: jest.fn(async (r: AiConversationRequest) => (await r.executeTool({ id: '1', name: 't', input: {} }), { ...result(text), toolCallCount: 1 })) };
    const withTool = { ...request, system: "Today's date: 2027-01-02.", userMessage: 'tell me', executeTool: async () => ({ content: JSON.stringify(found), isError: false }) } as unknown as AiConversationRequest;
    const out = await runWithDraftGuard(provider as unknown as AiProvider, withTool, { offersDrafts: false, madeDraft: () => false, facts: '' });
    return { asked: provider.runConversation.mock.calls.length, text: out.text };
  };

  it.each<[string, unknown, string]>([
    ['what is needed', low, '- Blue Pen: 16 needed\n- Steel Ruler: 8 needed'],
    ['rounded to a lakh', sales, '31 orders, about ₹1.2 lakh.'],
    ['rounded in Hinglish', sales, 'Lagbhag ₹1.2 lakh ki sale, takriban 30 order.'],
    ['an average', sales, '₹3,819 an order on average.'],
    ['weeks', days, 'Week 1: ₹67,550\nWeek 2: ₹76,100'],
    ['what one customer owes in all', bills, '- Kumar: ₹18,400\n- Asha: ₹19,950'],
    ['how late', bills, '- INV-42: 35 days late\n- INV-51: 13 days late'],
    ['nothing at all', { rows: [] }, 'There were 0 orders, ₹0 in sales.'],
    ['a telephone number', { phone: '+919876543210' }, 'Kumar: 98765 43210'],
  ])('%s', async (_what, found, text) => expect(await ask(found, text)).toEqual({ asked: 1, text }));

  it.each<[string, unknown, string]>([
    ['other weeks', days, 'Week 1: ₹2,31,417\nWeek 2: ₹1,87,263'],
    ['other customers', bills, '- Sharma: ₹72,400\n- Gupta: ₹28,900'],
    ['orders on a day without any', { rows: [] }, '14 orders, ₹46,500 in sales.'],
    ['nothing left of two that are there', low.slice(0, 2), '- Blue Pen: 0 left\n- Steel Ruler: 0 left'],
  ])('and not %s', async (_what, found, text) => expect(await ask(found, text)).toEqual({ asked: 2, text: REPLIES.notLookedUp }));
});

describe('a change to the draft that waits', () => {
  const draft = 'Supplier: Acme Foods\n- 50 × Blue Pen @ ₹25\n- 20 × Steel Ruler @ ₹40';
  const history = [
    { role: 'user', text: 'PO to Acme Foods: 50 Blue Pen at 25 and 20 Steel Ruler at 40.' },
    { role: 'assistant', text: 'Draft #7 is ready to review: 50 × Blue Pen at ₹25, 20 × Steel Ruler at ₹40.' },
  ] as never;
  const run = async (userMessage: string, texts: string[], check: Partial<TurnCheck> = { draft }) => {
    const { provider, seen } = providerOf(...texts);
    const out = await runWithDraftGuard(provider, { ...request, history, userMessage }, { offersDrafts: true, madeDraft: () => false, facts: draft, ...check });
    return { text: out.text, seen };
  };

  it.each([
    ['supplier Zenith Traders le lo', 'To proceed, I need to know what products and quantities you want to order from them.'],
    ['रूलर हटा दो', 'कौन सा सप्लायर चाहिए, बताइए।'],
    ['ரூலரை எடுத்து விடு', 'எந்த பொருள்கள் வேண்டும் என்று சொல்லுங்கள்.'],
    ['remove the ruler', 'Updated draft #7 is ready: 50 × Blue Pen.'],
  ])('is not asked for all over again: %s', async (message, reply) => {
    const { seen, text } = await run(message, [reply, 'Is it the Steel Ruler you mean?']);
    expect(seen).toHaveLength(2);
    expect(seen[1]!.operatorNote).toContain(draft);
    // The sentence that was copied as if it were the work is not read again.
    expect(seen[1]!.history.map((turn) => turn.text).join()).not.toContain('ready to review');
    expect(text).toBe('Is it the Steel Ruler you mean?');
    // Asking can be right here: a call that it has to make could be a guess.
    expect(seen[1]!.mustUseTool).toBeUndefined();
  });

  it.each(['The draft is on your screen.', 'Ruler removed. The draft is on your screen.', 'Removed the ruler: 50 × Blue Pen at ₹25.', 'Your draft is waiting below. Approve it when it looks right.', 'ड्राफ्ट आपकी स्क्रीन पर है।', LEFT_OUT])('is not made by saying that a draft is there: %s', async (reply) => {
    for (const check of [{ draft }, {}]) {
      const { seen, text } = await run('remove the ruler', [reply], check);
      expect(text).toBe(REPLIES.draftUnchanged);
      expect(seen[1]!.operatorNote).toContain('20 × Steel Ruler');
      // Nor is there a sentence in the chat that could be said again.
      expect(seen[1]!.history.at(-1)!.text).toBe(LEFT_OUT);
    }
  });

  it('may be told where the draft is when that was the question, or beside an answer', async () => {
    const reply = 'Draft #7 is still waiting for your approval.';
    const more = `Kumar Traders is a customer, not a supplier. ${reply}`;
    for (const [message, said] of [['is my draft still there?', reply], ['yes', reply], ['show me the draft', reply], ['take Kumar Traders instead', more]] as const) {
      const { seen, text } = await run(message, [said]);
      expect([text, seen.length]).toEqual([said, 1]);
    }
  });

  it('is not said to wait when there is no draft at all', async () => {
    const { provider, seen } = providerOf('The draft is on your screen.');
    expect((await runWithDraftGuard(provider, { ...request, userMessage: 'order 50 blue pen' }, { offersDrafts: true, madeDraft: () => false })).text).toBe(REPLIES.noDraftMade);
    expect(seen).toHaveLength(2);
    // An order on file can be a draft too.
    const looked = 'PO-00012 of Acme Foods: 40 Blue Pen. The draft is waiting for approval.';
    const provider2 = { runConversation: jest.fn(async (r: AiConversationRequest) => (await r.executeTool({ id: '1', name: 'open_record', input: {} }), { ...result(looked), toolCallCount: 1 })) };
    const opened = { ...request, userMessage: 'show PO 12', executeTool: async () => ({ content: '{"number":"PO-00012","items":[{"name":"Blue Pen","quantity":40}]}', isError: false }) } as unknown as AiConversationRequest;
    expect((await runWithDraftGuard(provider2 as unknown as AiProvider, opened, { offersDrafts: true, madeDraft: () => false })).text).toBe(looked);
    expect(provider2.runConversation).toHaveBeenCalledTimes(1);
  });

  it('is found in the last answer when no draft is known to wait', async () => {
    expect((await run('remove the ruler', ['Which supplier is it for?', 'ok'], {})).seen[1]!.operatorNote).toContain('20 × Steel Ruler');
  });

  it('says that the draft is as it was when it was claimed twice', async () => {
    const { text } = await run('remove the ruler', ['Updated draft #7 is ready: 50 × Blue Pen.']);
    expect(text).toBe(REPLIES.draftUnchanged);
    expect(isFailedReply(text)).toBe(true);
  });

  it('leaves the question alone that a slip without a direction needs', async () => {
    const { seen } = await run(`record this\n\n${WHO_PAID_UNKNOWN}`, ['Did you receive this, or pay it?'], { draft, people: ['Kumar Traders'] });
    expect(seen).toHaveLength(1);
  });

  it('is no matter for a question, for thanks, or once a tool has drafted', async () => {
    expect((await run('kitna total hai?', ['Kis cheez ka total chahiye?'])).seen).toHaveLength(1);
    expect((await run('thanks', ['Anything else?'])).seen).toHaveLength(1);
    expect((await run('remove the ruler', ['Anything else?'], { draft, madeDraft: () => true })).seen).toHaveLength(1);
  });
});

describe('a question back for what is there already', () => {
  const ask = async (userMessage: string, reply: string, check: Partial<TurnCheck>) => {
    const { provider, seen } = providerOf(reply, 'Done.');
    await runWithDraftGuard(provider, { ...request, userMessage }, { offersDrafts: true, madeDraft: () => false, ...check });
    return seen;
  };

  it('is asked again when the message names the supplier, with no number and no question mark', async () => {
    const order = 'Prepare a purchase order to Acme Foods for everything that is low on stock in Chennai.';
    const reply = 'I need to know which supplier you want to order from for the low stock items in Chennai.';
    expect((await ask(order, reply, { people: ['Acme Foods'] }))[1]!.operatorNote).toContain(TRY_THE_TOOL_NOTE);
    expect(await ask('Prepare a purchase order for everything that is low.', reply, {})).toHaveLength(1);
  });

  const record = 'The person is looking at one purchase order (kind purchase-order, id 42).';
  it.each(['isme abhi kitna maal aana baaki hai?', 'इसमें कितना बाकी है?', 'இதில் இன்னும் எவ்வளவு வர வேண்டும்?', 'how much of it is still to come?'])('opens the record of the page: %s', async (message) => {
    const seen = await ask(message, 'Aap kis order ke baare mein puch rahe hain?', { record });
    expect(seen[1]!.operatorNote).toContain(record);
  });
  it('and not for a greeting on that page', async () => expect(await ask('hi', 'Hello! How can I help?', { record })).toHaveLength(1));
});
