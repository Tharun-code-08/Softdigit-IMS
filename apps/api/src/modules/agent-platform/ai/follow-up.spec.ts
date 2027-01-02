import { asksBack, namedIn, newSubjects, shopsNamedIn, pointsAtThis, wantsDocument, wantsSomething } from './follow-up';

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
