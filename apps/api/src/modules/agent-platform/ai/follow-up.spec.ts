import { asksBack, goesWithTheDraft, namedIn, newSubjects, plainSubject, shopsNamedIn, pointsAtThis, toolOf, wantsDocument, wantsSomething } from './follow-up';

const SHOPS = ['Pune FC Road', 'Chennai Main', 'Main Store'];
const LAST = 'What is low on stock in Chennai?\nIn Chennai, Blue Pen is low: 4 left, minimum 20.';
const fresh = (message: string, last = LAST) => newSubjects(message, last, { shops: shopsNamedIn(message, SHOPS), people: namedIn(message, ['Kumar Traders', 'Asha Stores']) });

describe('a message that asks the last question for something else', () => {
  it.each([
    ['And for Pune?', 'Pune FC Road'],
    ['aur pune mein?', 'Pune FC Road'],
    ['और पुणे में?', 'Pune FC Road'],
    ['புனேவில்?', 'Pune FC Road'],
    ['புனேக்கு?', 'Pune FC Road'],
    ['aur Kumar ka?', 'Kumar Traders'],
    ['and last month?', 'last month'],
    ['aur pichle mahine?', 'last month'],
    ['और पिछले महीने?', 'last month'],
    ['கடந்த மாதம்?', 'last month'],
    ['and in November?', 'november'],
  ])('%s', (message, subject) => expect(fresh(message)).toContain(subject));

  it('knows a shop by a word of its own, and none by a word that many have', () => {
    expect([shopsNamedIn('pune ka stock', SHOPS), shopsNamedIn('main road ka maal', SHOPS), shopsNamedIn('Main Store', SHOPS)]).toEqual([['Pune FC Road'], [], ['Main Store']]);
  });

  it('also when it goes back to the first one', () => {
    expect(fresh('And Chennai again?', 'And for Pune?\nIn Pune, Steel Ruler is low: 2 left.')).toEqual(['Chennai Main']);
  });

  it('and about another product', () => {
    expect(newSubjects('steel ruler?', LAST, { products: ['RUL01', 'Steel Ruler'] })).toEqual(['RUL01']);
    expect(newSubjects('blue pen?', LAST, { products: ['PEN01', 'Blue Pen'] })).toEqual([]);
  });

  it.each(['thanks', 'ok thanks', 'dhanyavad', 'धन्यवाद', 'நன்றி', 'which of these is the dearest?', 'inme sabse mehnga kaunsa hai?', 'इनमें सबसे महंगा कौन सा है?', 'இதில் எது விலை அதிகம்?', 'And Chennai?', 'சென்னையில்?', 'may I ask why?', 'order those'])(
    'is not one that goes on with the same: %s',
    (message) => expect(fresh(message)).toEqual([]),
  );

  it('has nothing to differ from at the start of a chat', () => expect(fresh('And for Pune?', '')).toEqual([]));
});

describe('what a second question is told', () => {
  const named = { people: ['Kumar Traders'], shops: ['Pune'], products: ['PEN01'] };
  const plain = (subject: string, said = '') => plainSubject(subject, named, '2027-01-02', said);

  it('is the shop, the name and the dates as a tool needs them', () => {
    expect(['Pune', 'Kumar Traders', 'PEN01', 'last month', 'last year'].map((one) => plain(one))).toEqual(['"Pune" (a shop)', '"Kumar Traders" (a customer or supplier on file)', 'PEN01', 'last month (2026-12-01 to 2026-12-31)', 'last year']);
    expect(plainSubject('last month', named, undefined, '')).toBe('last month');
  });

  it('has no dates for a month of another year', () => {
    expect(plain('november', 'and November? GST for October 2026')).toBe('november (2026-11-01 to 2026-11-30)');
    expect(plain('november', 'and November 2025?')).toBe('november');
    expect(plain('november', 'and November? GST for October 2025')).toBe('november');
  });

  const offered = ['low_stock', 'top_selling', 'sales_overview', 'customer_dues', 'supplier_payables', 'gst_summary'];
  it.each([
    ['What is low on stock in Chennai?', 'low_stock'],
    ['कौन सा माल कम है?', 'low_stock'],
    ['எந்த பொருள் குறைவாக இருக்கிறது?', 'low_stock'],
    ['What do we owe Acme?', 'supplier_payables'],
    ['सप्लायर को कितना देना है?', 'supplier_payables'],
    ['Asha Stores ka kitna baaki hai?', 'customer_dues'],
    ['Who owes us money?', 'customer_dues'],
    ['इस महीने की बिक्री कितनी है?', 'sales_overview'],
    ['What was our GST for October 2026?', 'gst_summary'],
    ['Which product sold the most this month?', 'top_selling'],
    ['sabse zyada kya bika?', 'top_selling'],
    ['इस महीने सबसे ज़्यादा क्या बिका?', 'top_selling'],
    ['இந்த மாதம் அதிகம் விற்ற பொருள் எது?', 'top_selling'],
    ['Which POs are due this week?', null],
    ['Are any supplier bills overdue?', null],
    ['Is the blue pen out?', null],
    ['show my sales orders', null],
    ['what is 4 and 20 together?', null],
  ])('knows the tool of %s', (question, tool) => expect(toolOf([question, 'And for Pune?'], offered)).toBe(tool));

  it('goes by the latest question that says it, and names no tool that is not offered', () => {
    expect(toolOf(['What is low on stock?', 'sales today?', 'and yesterday?'], offered)).toBe('sales_overview');
    expect(toolOf(['What is low on stock?', 'GST for October?'], ['low_stock'])).toBeNull();
    // Not the tool of a question before the one that is meant.
    expect(toolOf(['What is low on stock?', 'Which POs are due this week?', 'and next week?'], offered)).toBeNull();
    expect(toolOf(['What is low on stock?', 'புனேவில்?', 'and Chennai?'], offered)).toBe('low_stock');
  });
});

describe('a message that goes with the draft as it is', () => {
  it.each(['yes', 'ok', 'haan ji', 'theek hai', 'go ahead', 'हाँ', 'சரி', 'show me the draft', 'draft dikhao', 'ड्राफ्ट दिखाओ'])('is seen: %s', (message) => expect(goesWithTheDraft(message)).toBe(true));
  it.each(['ok make it 80', 'yes, and add 20 rulers', 'remove the ruler', 'remove the ruler from the draft', 'show the draft without the ruler', 'हाँ, रूलर हटा दो'])('is a change: %s', (message) => expect(goesWithTheDraft(message)).toBe(false));
});

describe('a reply that asks back', () => {
  it.each([
    'I need to know which supplier to order from for the Blue Pens.',
    "I'll create a draft for Zenith Traders. To proceed, I need to know what products and quantities you want.",
    'Please tell me the supplier.',
    'Kis supplier se?',
    'Supplier ka naam bataiye.',
    'सप्लायर का नाम बताइए।',
    'எந்த சப்ளையர் என்று சொல்லுங்கள்.',
  ])('with or without a question mark: %s', (reply) => expect(asksBack(reply)).toBe(true));

  it.each(['Blue Pen: 4 left.', 'The draft is ready to review below.', 'Kal ₹36,000 ki sales hui.', 'आज 12 ऑर्डर हुए।', '40 மூட்டை இருக்கிறது.', 'You are welcome.'])('is not: %s', (reply) => expect(asksBack(reply)).toBe(false));
});

describe('what a message wants', () => {
  it('is something to be done, and no question, greeting or thanks', () => {
    for (const message of ['supplier Zenith Traders le lo', 'remove the ruler', 'can you remove the ruler?', 'रूलर हटा दो', 'ரூலரை எடுத்து விடு']) expect([message, wantsSomething(message)]).toEqual([message, true]);
    for (const message of ['thanks', 'ok', 'hi bhai', 'pen stock?', 'kitna bacha hai', 'कितना बचा है', 'எவ்வளவு இருக்கு', 'नमस्ते', 'வணக்கம்', '👍']) expect([message, wantsSomething(message)]).toEqual([message, false]);
  });

  it('is a document when it names one', () => {
    for (const message of ['Prepare a purchase order to Acme Foods for everything that is low', 'acme se pen mangwao', 'एक्मे को ऑर्डर भेज दो', 'Acme-க்கு ஆர்டர் போடு']) expect([message, wantsDocument(message)]).toEqual([message, true]);
    for (const message of ['pen stock', 'is the order late?', 'thanks']) expect([message, wantsDocument(message)]).toEqual([message, false]);
  });

  it('is the record on the page when it points at it', () => {
    for (const message of ['isme abhi kitna maal aana baaki hai?', 'is it late?', 'इसमें कितना बाकी है?', 'இதில் இன்னும் எவ்வளவு?']) expect([message, pointsAtThis(message)]).toEqual([message, true]);
    for (const message of ['hi', 'thanks', 'धन्यवाद', 'நன்றி', 'Kumar ka kitna baaki hai?']) expect([message, pointsAtThis(message)]).toEqual([message, false]);
  });
});
