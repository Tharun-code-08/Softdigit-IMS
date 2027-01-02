import { AgentTaskStatus } from '@prisma/client';
import { LEFT_OUT, isFailedReply, saysChanged, saysDraftStands, saysOnlyDraftStands, APPROVAL_WORDS, asksForApproval, asksWhichStore, claimsDone, claimsDraftMade, honestReply, missedScript, plainWords, quantityOneNeverSaid, statedFigures, ungroundedFigures, ungroundedNumbers, valuesIn, withoutFailures, wrongScript } from './reply-guard';

const FALSE_SUCCESS = 'Task #23 approved. Added 57 new products: GEN033–GEN089';

describe('reply guard', () => {
  it.each([
    FALSE_SUCCESS,
    '✅ Added 57 new products.',
    'I have added all the items to your catalogue.',
    "I've successfully created the purchase order.",
    'I have confirmed PO-00012 for you.',
    'We’ve now confirmed the order with Ravi Traders.',
    'I have confirmed that order for you.',
    'I’ve confirmed it.',
    'I have confirmed your purchase order.',
    'I have now confirmed PO 12.',
    'Your products have been added.',
    'They may not show yet because of a search indexing delay.',
  ])('knows "%s" for a claim', (text) => expect(claimsDone(text)).toBe(true));

  it.each([
    'There are 42 pens in stock.',
    'PO-00012 was created on 3 December for Ravi Traders.',
    'Nothing has been added yet.',
    'Once you approve, the products will be created.',
    "I've made a draft for you: reply *approve* to add it.",
    '3 orders today, ₹4,500 in all.',
    'I can draft it, but I have not saved anything.',
    'Yes, the goods receipt GR-5 has been posted.',
    '✅ PO-12 approved on 3 December.',
    'PO-00012 is confirmed, 40 still to come.',
    'PO-00012 was confirmed on 3 December.',
    'I have not confirmed it yet.',
    'I’ve confirmed that 40 bags are in the main store.',
    'I have confirmed with the records: 3 orders are open.',
    'I confirmed the stock: 40 bags.',
    'I have confirmed PO-00012 is still open.',
  ])('lets "%s" through', (text) => expect(claimsDone(text)).toBe(false));

  it('replaces the false success with the true state', () => {
    const reply = honestReply(FALSE_SUCCESS, { pending: null, last: { taskNumber: 22, status: AgentTaskStatus.COMPLETED } });
    expect(reply).toContain('nothing waiting for your approval');
    expect(reply).toContain('nothing was added');
    expect(reply).toContain('Task #22');
    expect(reply).not.toContain('GEN033');
  });

  it('does not let a written-out draft stand for a real one', () => {
    const fake = '📝 New products\n1. Rice 5kg — ₹450\nReply *approve* to add these.';
    expect(asksForApproval(fake)).toBe(true);
    expect(honestReply(fake, { pending: null, last: null })).toContain('haven’t made a draft');
    expect(honestReply(fake, { pending: { taskNumber: 24, fromThisTurn: true }, last: null })).toBe(fake);
  });

  it('lets a clarifying yes/no question through', () => {
    const question = 'Shall I draft it for Ravi Traders? Reply yes to confirm.';
    expect(honestReply(question, { pending: null, last: null })).toBe(question);
  });

  it('keeps a waiting draft waiting', () => {
    expect(honestReply(FALSE_SUCCESS, { pending: { taskNumber: 24, fromThisTurn: false }, last: null })).toContain('Task #24 is still waiting');
  });

  it.each(['approve all', 'yes approve', 'Approve task 23', 'approve all the items', 'ok confirm these 57 products'])('reads "%s" as an approval', (text) => expect(APPROVAL_WORDS.test(text)).toBe(true));

  it.each(['yes', 'confirm sales order SO-12', 'approved by Ravi', 'approve the PO for Ravi Traders'])('leaves "%s" to the rest', (text) => expect(APPROVAL_WORDS.test(text)).toBe(false));

  it('takes tool names out of a reply', () => {
    expect(plainWords('I can draft new products (create_product) or use update_product.', ['create_product', 'update_product'])).toBe('I can draft new products or use update product.');
  });
});

describe('a draft that was never made, in the person’s language', () => {
  it.each(['कुमार एजेंसीज़ से 40 ब्लू पेन का पर्चेज़ ऑर्डर ड्राफ्ट कर दिया है। अप्रूव करें।', 'Draft kar diya hai, approve karo', 'வரைவு உருவாக்கப்பட்டது. அப்ரூவ் செய்யுங்கள்'])('knows %j', (text) => {
    expect([claimsDraftMade(text), asksForApproval(text)]).toEqual([true, true]);
  });
  it.each(['Aapka order deliver ho gaya hai', '3 PO अप्रूव के लिए बाकी हैं', 'ऑर्डर #5 डिलीवर हो गया'])('does not take %j for one', (text) => {
    expect([claimsDraftMade(text), asksForApproval(text)]).toEqual([false, false]);
  });
});

describe('withoutFailures', () => {
  const turn = (role: string, text: string) => ({ role, text });
  it('drops the assistant’s old "not found", in any language, and keeps the rest', () => {
    const kept = [turn('user', 'blue pen stock'), turn('user', 'கடுகு'), turn('assistant', 'Steel Ruler: 12 pcs.'), turn('assistant', '📋 *Draft #4*: the pencil is not in your products yet'), turn('user', 'maggi'), turn('assistant', 'Maggi isn’t in your product list. Add it?')];
    const chat = [kept[0]!, turn('assistant', "I couldn't find Blue Pen. Give me the exact name."), kept[1]!, turn('assistant', 'கடுகு பட்டியலில் இல்லை.'), turn('assistant', 'The product was not found.'), ...kept.slice(2)];
    // The last one stays: "yes, add it" answers it.
    expect(withoutFailures(chat)).toEqual(kept);
  });
});

describe('claimsDraftMade', () => {
  it.each([
    'Your updated purchase order draft #7 is ready to review: 80 × Blue Pen.',
    'Draft #8 is ready to review: 50 × Blue Pen at ₹25.',
    'Updated: the draft is ready to review.',
    'Purchase Order #PO-00013\nSupplier: Zenith Traders\nStatus: DRAFT',
    'Done. Approve or cancel.',
    'I have confirmed PO-00012.',
  ])('knows %j says a draft was made or changed', (text) => expect(claimsDraftMade(text)).toBe(true));

  it.each([
    'Which supplier should I order from?',
    'Blue Pen has 120 in stock.',
    'Once you approve or cancel the draft, I can start another.',
    'I have not made a draft yet.',
    'Draft #7 is still waiting for your approval.',
    'PO-00012 is confirmed, 40 still to come.',
    '',
  ])('does not take %j for one', (text) => expect(claimsDraftMade(text)).toBe(false));
});

describe('a draft said to be there', () => {
  it.each([
    'The draft is on your screen.',
    'Your draft is waiting below.',
    'Draft #7 is still waiting for your approval.',
    'The draft is with you.',
    'Draft on your screen.',
    'The draft stands.',
    "Here's your updated draft:",
    'Draft aapki screen par hai.',
    'Draft neeche hai, dekh lijiye.',
    'ड्राफ्ट आपकी स्क्रीन पर है।',
    'ड्राफ्ट नीचे है।',
    'வரைவு உங்கள் திரையில் உள்ளது.',
    'வரைவு கீழே உள்ளது.',
  ])('is seen: %s', (text) => expect([saysDraftStands(text), saysOnlyDraftStands(text)]).toEqual([true, true]));

  it.each([
    'The draft is as it was: I have not changed it. Tell me the change once more, for example “make it 80” or “remove the ruler”.',
    'I have not made or changed a draft yet. Tell me the supplier or customer, the products and the quantities, and I will prepare it.',
    'There is no draft waiting.',
    'Shall I put the draft on your screen?',
    'I will show the draft here once you tell me the supplier.',
    'Once you approve the draft, the stock here goes down.',
    'Blue Pen is below its minimum.',
    'Draft abhi screen par nahi hai.',
    'ड्राफ्ट के लिए सप्लायर बताइए।',
    'வரைவு தயாரிக்க சப்ளையர் பெயர் சொல்லுங்கள்.',
  ])('is not seen: %s', (text) => expect(saysDraftStands(text)).toBe(false));

  it('is told apart from an answer that says it too', () => {
    const text = 'Blue Pen has 120 in stock. Draft #7 is still waiting for your approval.';
    expect([saysDraftStands(text), saysOnlyDraftStands(text)]).toEqual([true, false]);
    expect(saysOnlyDraftStands('The draft is on your screen. Reply approve to go on.')).toBe(true);
  });

  it.each(['Ruler removed.', 'Removed the ruler: 50 × Blue Pen at ₹25.', 'I have changed it to 80.', 'Ruler hata diya hai.', 'रूलर हटा दिया है।', 'ரூலரை நீக்கிவிட்டேன்.', 'ரூலர் நீக்கப்பட்டது.'])('a change said to be made is seen: %s', (text) => expect(saysChanged(text)).toBe(true));
  it.each(['I have not changed it.', 'Tell me what you want changed.', 'It can be added in the app.', 'Should the ruler be removed?', 'Kumar Traders is a customer, not a supplier.', 'Ruler abhi hata nahi diya hai.'])('and not in: %s', (text) => expect(saysChanged(text)).toBe(false));

  it('what stands in for an answer that was left out is no answer', () => {
    expect([isFailedReply(LEFT_OUT), isFailedReply('An earlier answer stood here.'), isFailedReply('An earlier answer was wrong: Blue Pen has 120.')]).toEqual([true, true, false]);
  });
});

describe('a customer said to have been asked', () => {
  it.each([
    'I have reminded Kumar about INV-0042.',
    "I've just reminded *Kumar Traders*.",
    'I have asked Kumar to pay ₹18,400.',
    'I have sent a payment request to Kumar Traders.',
    'I’ve emailed Kumar to pay INV-0042.',
    '✅ Reminder sent to Kumar.',
    'maine Kumar ko yaad dila diya',
    'मैंने कुमार को याद दिला दिया है।',
    'நான் குமாருக்கு நினைவூட்டிவிட்டேன்',
    'I have emailed Kumar about INV-0042.',
    'குமாருக்கு நினைவூட்டல் அனுப்பிவிட்டேன்.',
  ])('is never true of the model itself: %s', (text) => {
    expect(claimsDone(text)).toBe(true);
    expect(claimsDraftMade(text)).toBe(true);
  });

  it.each([
    'Kumar was asked last on 12 December 2026.',
    'You asked Kumar last on 12 December.',
    'A reminder was sent on 12 December.',
    'The reminder draft is waiting for your yes.',
    'I have not reminded Kumar yet.',
    'I will remind Kumar once you approve.',
    'I reminded you about that earlier.',
    'Shall I remind Kumar?',
    'Kumar ko reminder 12 December ko bheja gaya tha.',
    '✅ Reminder sent on 12 December 2026.',
    'Maine draft banaya hai, approve karte hi reminder bhej diya jayega.',
    'मैंने तैयारी कर ली है, आपके हाँ कहते ही रिमाइंडर भेज दिया जाएगा।',
    'मैंने आपको याद दिला दिया है।',
  ])('is left alone as a fact, a question or a plan: %s', (text) => {
    expect(claimsDone(text)).toBe(false);
    expect(claimsDraftMade(text)).toBe(false);
  });
});

describe('asksWhichStore and the "Draft ready" claim', () => {
  it.each(['Which warehouse should I write them off from?', 'I need to know which store this is for. Which location?', 'Which warehouse/store do you mean?'])('sees a store question: %s', (text) => {
    expect(asksWhichStore(text)).toBe(true);
  });
  it.each(['Blue Pen has 4 left in the Chennai warehouse.', 'Do you want me to order it?', 'Which supplier should I use?', 'Chennai store is low on pens, which pen do you mean?'])('leaves other replies alone: %s', (text) => {
    expect(asksWhichStore(text)).toBe(false);
  });
  it('sees "Draft ready: 50 × Blue Pen" and "Draft #8 ready" as a claim, but not a refusal', () => {
    expect(claimsDraftMade('Draft ready: 50 Blue Pen at ₹25 to Acme Foods.')).toBe(true);
    expect(claimsDraftMade('Draft #8 ready to approve.')).toBe(true);
    expect(claimsDraftMade('The draft is not ready yet, which supplier?')).toBe(false);
  });
});

describe('draft claims in Hindi, Hinglish and Tamil', () => {
  it.each([
    'Acme Foods के लिए पर्चेज़ ऑर्डर ड्राफ्ट तैयार है, जिसमें 50 ब्लू पेन शामिल हैं।',
    'Acme Foods se 2 dozen (24) Blue Pen ka order draft tayyar hai.',
    'Draft ban gaya, review karke approve karein.',
    'ड्राफ्ट बन गया है, कृपया देखें।',
    'வரைவு தயார், பார்க்கவும்.',
  ])('sees a claim: %s', (text) => {
    expect(claimsDraftMade(text)).toBe(true);
  });
  it.each([
    'Draft abhi tayyar nahi hai, pehle supplier ka naam batao.',
    'अगर आप चाहें तो मैं ड्राफ्ट तैयार कर दूँगा, सप्लायर बताइए।',
    'Kitne blue pen chahiye?',
    'Blue Pen ka stock 120 hai.',
    'Blue Pen ke 10 pcs ka order already hai.',
  ])('leaves a question or a refusal alone: %s', (text) => {
    expect(claimsDraftMade(text)).toBe(false);
  });
});

describe('figures stated with no lookup', () => {
  it('finds ₹ amounts and big numbers, in English or Devanagari digits, and skips dates and years', () => {
    expect(statedFigures('आज (19 दिसंबर 2026) की बिक्री: ₹58,650, 2026-12-19')).toEqual(['58650']);
    expect(statedFigures('Revenue ₹३६,०००, stock 120, GST 90000')).toEqual(['36000', '120', '90000'].filter((f) => f !== '120'));
    expect(statedFigures('Blue Pen: 12 pcs at ₹25')).toEqual([]);
  });
  it('flags a figure that is nowhere in what the model was given, and not one that is', () => {
    expect(ungroundedFigures('Aaj ₹58,650 ki sales hui.', 'kal kitna maal bika')).toEqual(['58650']);
    expect(ungroundedFigures('Draft #7: 50 × Blue Pen = ₹1,250 to Acme Foods.', 'PENDING TASK #7: 50 x Blue Pen at ₹25 = ₹1,250.')).toEqual([]);
    expect(ungroundedFigures('Kal ₹36,000 ki sales hui.', 'Yesterday: ₹36000 revenue\nkal ki sales?')).toEqual([]);
  });
});

describe('the wrong script', () => {
  it('is Devanagari or Tamil back to a person who wrote in English letters', () => {
    expect(wrongScript('kal kitna maal bika', 'आज की बिक्री ₹36,000 है और 12 ऑर्डर हुए हैं')).toBe(true);
    expect(wrongScript('blue pen evlo stock irukku', 'நீல பேனா 120 உள்ளது, இன்னும் வேண்டுமா')).toBe(true);
  });
  it('is fine when the person wrote in that script, or the reply is in English letters', () => {
    expect(wrongScript('आज की बिक्री कितनी है?', 'आज की बिक्री ₹36,000 है')).toBe(false);
    expect(wrongScript('kal kitna maal bika', 'Kal ₹36,000 ka maal bika, 12 orders.')).toBe(false);
    expect(wrongScript('👍', 'ठीक है, धन्यवाद आपका')).toBe(false);
  });
});

describe('the own script missed', () => {
  const ENGLISH = 'You have 40 bags of rice in the main store, and 12 more are on their way from Acme Foods.';

  it.each([
    ['அரிசி எவ்வளவு இருக்கு?', ENGLISH],
    ['चावल कितना बचा है?', ENGLISH],
    ['2 kg அரிசி stock இருக்கா சொல்லுங்க', ENGLISH],
    // The language, in English letters: they typed in their own, so they read it better in that.
    ['चावल कितना बचा है?', 'Aapke paas main store mein 40 bag chawal bache hain, aur 12 bag Acme Foods se aa rahe hain.'],
    // Hindi back to Tamil.
    ['அரிசி எவ்வளவு இருக்கு?', 'आपके मुख्य स्टोर में चावल के 40 बैग हैं और 12 बैग एक्मे फूड्स से आ रहे हैं'],
  ])('sees it: %s', (wrote, reply) => expect(missedScript(wrote, reply)).toBe(true));

  it.each([
    ['Tamil with names in English', 'அரிசி எவ்வளவு இருக்கு?', 'Main Store-ல் 40 bag Basmati Rice Premium 25 kg (RICE-025) இருக்கிறது, Acme Foods Private Limited-இடம் இருந்து 12 வருகிறது'],
    ['a short reply', 'அரிசி எவ்வளவு இருக்கு?', 'Basmati Rice: 40 bag'],
    ['one word in a question that is English', 'stock of அரிசி?', ENGLISH],
    ['a question in English', 'how much rice is left', ENGLISH],
    ['a product code alone', 'RICE-025', ENGLISH],
    ['a reply in English that was asked for', 'அரிசி எவ்வளவு இருக்கு? ஆங்கிலத்தில் சொல்லுங்க', ENGLISH],
    ['the same in Hindi', 'चावल कितना है, अंग्रेज़ी में बताओ', ENGLISH],
    ['too few letters to tell', 'ஆம்', ENGLISH],
    ['a short right answer in Tamil', 'இந்த மாதம் அதிகம் விற்ற பொருள் எது?', '*Basmati Rice 25 kg* - **31** பைகள்'],
    ['a short right answer in Hindi', 'चावल कितना बचा है?', 'Basmati Rice 25 kg: 40 बोरी'],
    ['a name and its amount', 'ஆஷா ஸ்டோர்ஸ் பாக்கி எவ்வளவு?', 'Asha Stores: ₹52,000'],
    ['English words that Tamil has taken in', 'அரிசி எவ்வளவு?', 'Stock 40, minimum 50 இருக்கு'],
  ])('leaves alone %s', (_what, wrote, reply) => expect(missedScript(wrote, reply)).toBe(false));
});

describe('a short answer in English to a question that was not', () => {
  const found = '[{"description":"Basmati Rice 25 kg","currentStock":40,"minStockLevel":50,"suggestedOrderQty":60}]';
  it.each([
    ['எதை மறுபடியும் ஆர்டர் செய்ய வேண்டும்?', '*Basmati Rice 25 kg*: 40 left, minimum 50. Order 60.'],
    ['क्या दोबारा मंगवाना चाहिए?', 'Order 60 for Basmati Rice.'],
    ['चावल कितना बचा है?', '40 bags left in stock.'],
  ])('is seen: %s', (wrote, reply) => expect(missedScript(wrote, reply, valuesIn(found))).toBe(true));

  it('goes by the names that were looked up, and not by the fields they stand in', () => {
    const shop = '[{"shopName":"The Order House","total":4}]';
    expect(missedScript('எந்த கடை?', 'The Order House: 4', valuesIn(shop))).toBe(false);
    expect(valuesIn(shop)).not.toMatch(/total|shopName/);
  });
});

describe('more ways a draft is claimed and a store is asked about', () => {
  it.each(['Draft updated from 50 to 80. Confirm "approve" kar dijiye.', 'Draft changed: 80 × Blue Pen.', 'Draft badal diya, 80 pen ke saath.'])('sees a claim with the draft word first: %s', (text) => {
    expect(claimsDraftMade(text)).toBe(true);
  });
  it.each([
    'Aap kis store ya warehouse ke baare mein puch rahe hain?',
    'Kaun se store ke liye order karna hai?',
    'Acme Foods से कम स्टॉक वाले सभी आइटम ऑर्डर करने के लिए, किस स्टोर या वेयरहाउस के लिए ऑर्डर करना है?',
    'इसे किस वेयरहाउस से निकालना है?',
  ])('sees a store question in Hinglish or Hindi: %s', (text) => {
    expect(asksWhichStore(text.includes('?') ? text : `${text}?`)).toBe(true);
  });
  it('does not take a plain statement about a store for a question', () => {
    expect(asksWhichStore('Chennai store mein 120 pen hai.')).toBe(false);
  });
});

describe('figures that nothing supports', () => {
  const given = 'kis kis se paisa lena hai';
  it('counts a list of small numbers with no lookup as made up', () => {
    const listed = 'Main store me 4 products khatam hone ko hai: Canon A4 - 5 bache, 26 chahiye; Stapler - 0 bache, 18 chahiye; Pen - 4 bache, 10 chahiye.';
    expect(ungroundedNumbers(listed, given)).toEqual(['26', '18', '10']);
  });
  it('does not count a task number, a date, a year, list numbering or the person\'s own numbers', () => {
    expect(ungroundedNumbers('Draft #12 ready. 1. Pen 2. Ruler, on 2026-12-19 in 2026.', given)).toEqual([]);
    expect(ungroundedFigures('Ok, 50 Blue Pen to Acme Foods.', 'acme ko 50 blue pen ka order')).toEqual([]);
  });
  it('finds amounts that the tool never returned', () => {
    const tool = '{"rows":[{"supplier_name":"Acme Foods","outstanding":52000},{"supplier_name":"Bharat Paper","outstanding":18500}]}';
    expect(ungroundedFigures('Total ₹4,104.08: Bharat Electricals ₹2,617.50, Exel Prima ₹1,486.58', `${given}\n${tool}`)).toEqual(['4104.08', '2617.50', '1486.58']);
    expect(ungroundedFigures('Acme Foods ₹52,000 and Bharat Paper ₹18,500, total ₹70,500', `${given}\n${tool}`)).toEqual(['70500']);
  });
});

describe('a quantity of 1 that nobody said', () => {
  const po = (quantity: number) => ({ supplier: 'Acme Foods', items: [{ product_query: 'blue pen', quantity }] });
  it('is a guess when no 1 was said anywhere in the chat', () => {
    expect(quantityOneNeverSaid(po(1), 'acme foods se blue pen mangwa do')).toBe(true);
    expect(quantityOneNeverSaid({ product_query: 'blue pen', quantity: 1, reason: 'toot gaye' }, '3 blue pen toot gaye'.replace('3', ''))).toBe(true);
  });
  it('is fine when the person meant one, in any of the usual ways, or gave another number', () => {
    for (const said of ['1 blue pen acme se', 'order one blue pen', 'ek blue pen mangwao', 'order a blue pen from acme', 'ஒரு பேனா வேண்டும்', 'एक पेन भेजो', '५० नहीं १ चाहिए']) {
      expect(quantityOneNeverSaid(po(1), said)).toBe(false);
    }
    expect(quantityOneNeverSaid(po(50), 'acme foods se 50 blue pen')).toBe(false);
  });
  it('counts a 1 said earlier in the chat or in the waiting draft', () => {
    expect(quantityOneNeverSaid(po(1), 'PENDING TASK #12 awaiting: 1 x Blue Pen\nmake the supplier Zenith')).toBe(false);
  });
});
