import { partiesNamed } from '@/common/matching/name-matching';
import { periodDates } from './date-words';

/**
 * What a message is about, next to the turn before it: "and for Pune?" after an answer about Chennai asks something new, and the figures
 * of that answer are not its answer. "Thanks" and "which of these is the dearest?" change nothing. Only names that are on file and words
 * for a period count, never just any new word.
 */

/** Words for a period, under one name in every language. The names of months stand for themselves. */
const PERIODS: ReadonlyArray<[string, RegExp]> = [
  ['today', /\b(?:today|aaj|indru|inn?aikk?u)\b|आज|இன்று|இன்னைக்கு|இன்றைய/iu],
  ['yesterday', /\b(?:yesterday|kal|neth?u|netru)\b|(?<!\p{L})कल(?![\p{L}\p{M}])|நேற்று|நேத்து|நேற்றைய/iu],
  ['this week', /\b(?:this\s+week|is\s+ha[fp]?h?te|indha\s+vaaram)\b|इस\s+हफ्ते|इस\s+सप्ताह|இந்த\s+வார/iu],
  ['last week', /\b(?:(?:last|previous|past)\s+week|pichh?le\s+ha[fp]?h?te|pona\s+vaaram)\b|पिछले\s+(?:हफ्ते|सप्ताह)|(?:போன|கடந்த|சென்ற)\s+வார/iu],
  ['this month', /\b(?:this\s+month|is\s+ma[hi]+ne|indha\s+maa?dham)\b|इस\s+मही|இந்த\s+மாத/iu],
  ['last month', /\b(?:(?:last|previous|past)\s+month|pichh?le\s+ma[hi]+ne|month\s+before|pona\s+maa?dham)\b|पिछले\s+मही|(?:போன|கடந்த|சென்ற)\s+மாத/iu],
  ['this quarter', /\bthis\s+quarter\b/iu],
  ['last quarter', /\b(?:last|previous)\s+quarter\b|पिछली\s+तिमाही/iu],
  ['this year', /\b(?:this\s+(?:financial\s+)?year|is\s+saal|indha\s+varusham)\b|इस\s+साल|இந்த\s+(?:ஆண்டு|வருட)/iu],
  ['last year', /\b(?:(?:last|previous)\s+(?:financial\s+)?year|pichh?le\s+saal|pona\s+varusham)\b|पिछले\s+साल|(?:போன|கடந்த|சென்ற)\s+(?:ஆண்டு|வருட)/iu],
  ['january', /\bjan(?:uary)?\b|जनवरी|ஜனவரி/iu],
  ['february', /\bfeb(?:ruary)?\b|फ़?रवरी|பிப்ரவரி/iu],
  ['march', /\bmarch\b|मार्च|மார்ச்/iu],
  ['april', /\bapr(?:il)?\b|अप्रैल|ஏப்ரல்/iu],
  // "may" asks for leave far more often than it names the month.
  ['may', /\b(?:in|for|of|and|since|aur)\s+may\b(?!\s+[a-z])|\bmay\s+(?:\d{4}|month|ka|ki|ke|me|mein)\b|(?<!\p{L})मई(?![\p{L}\p{M}])|மே\s+மாத/iu],
  ['june', /\bjune?\b|जून|ஜூன்/iu],
  ['july', /\bjuly?\b|जुलाई|ஜூலை/iu],
  ['august', /\baug(?:ust)?\b|अगस्त|ஆகஸ்ட்/iu],
  ['september', /\bsept?(?:ember)?\b|सितंबर|செப்டம்ப/iu],
  ['october', /\boct(?:ober)?\b|अक्टूबर|அக்டோப/iu],
  ['november', /\bnov(?:ember)?\b|नवंबर|நவம்ப/iu],
  ['december', /\bdec(?:ember)?\b|दिसंबर|டிசம்ப/iu],
];
const periodsIn = (text: string): string[] => PERIODS.flatMap(([name, pattern]) => (pattern.test(text) ? [name] : []));

/** "புனேவில்", "சென்னைக்கு", "சென்னையிலும்": in, to and also in a place, in one word. */
const TAMIL_ENDING = /(?:(?:வ|ய)ி(?:ல்|லும்)|ி(?:ல்|லும்)|க்கு|க்கும்|வும்|யும்)(?![\p{L}\p{M}])/gu;

/** Of these names on file, the ones a text names, in whatever letters. */
export function namedIn(text: string, names: readonly string[]): string[] {
  const words = `${text} ${/\p{Script=Tamil}/u.test(text) ? text.replace(TAMIL_ENDING, ' ') : ''}`;
  return partiesNamed(words, [...new Set(names)].map((name) => ({ id: name, name, gstin: null, phone: null }))).map(({ name }) => name);
}

/** Words that many shops have in their names, so that none of them names one. */
const ANY_SHOP = /^(?:main|branch|shop|store|stores|outlet|godown|warehouse|road|street|nagar|bazaar|market|mall|town|city|new|old|first|second|north|south|east|west|head|office|the|and)$/i;
/** Of these shops, the ones a text names by any word of their own: "Pune" is "Pune FC Road". */
export function shopsNamedIn(text: string, shops: readonly string[]): string[] {
  return [...new Set(shops)].filter((shop) => {
    const own = (shop.match(/\p{L}[\p{L}\p{M}]{2,}/gu) ?? []).filter((word) => !ANY_SHOP.test(word));
    return own.length ? namedIn(text, own).length > 0 : text.toLowerCase().includes(shop.toLowerCase());
  });
}

export type NamesOnFile = {
  /** The customers and suppliers, and the shops, that the message names. */
  people?: readonly string[];
  shops?: readonly string[];
  /** The products it is or may be about: names and codes, any of them. */
  products?: readonly string[];
};

/** What the message asks about that the question and answer before it were not about; empty when it goes on with the same. */
export function newSubjects(message: string, lastExchange: string, named: NamesOnFile): string[] {
  if (!lastExchange.trim()) return [];
  const before = lastExchange.toLowerCase();
  const people = [...(named.people ?? []), ...(named.shops ?? [])];
  const known = new Set([...namedIn(lastExchange, named.people ?? []), ...shopsNamedIn(lastExchange, named.shops ?? [])]);
  const products = named.products ?? [];
  const spokenOf = new Set(periodsIn(lastExchange));
  return [
    ...people.filter((name) => !known.has(name) && !before.includes(name.toLowerCase())),
    ...(products.length && !products.some((name) => before.includes(name.toLowerCase())) ? [products[0]!] : []),
    ...periodsIn(message).filter((period) => !spokenOf.has(period)),
  ];
}

/**
 * A subject of `newSubjects` as a tool needs it: a shop and a name as they are on file, a period in dates. Without dates when a year
 * was named that is not the year of those dates: then that year is meant.
 */
export function plainSubject(subject: string, named: NamesOnFile, today: string | undefined, said: string): string {
  if (named.shops?.includes(subject)) return `"${subject}" (a shop)`;
  if (named.people?.includes(subject)) return `"${subject}" (a customer or supplier on file)`;
  const dates = today && !named.products?.includes(subject) ? periodDates(subject, today) : null;
  const years: string[] = said.match(/\b20\d{2}\b/g) ?? [];
  return dates && (!years.length || years.some((year) => dates.includes(year))) ? `${subject} (${dates})` : subject;
}

/** What a question asks for, and the tool that answers it, the more particular first. The chat keeps the words of a turn and not its tools. */
const TOOL_OF: ReadonlyArray<[string, RegExp]> = [
  ['gst_summary', /\bgst\b|जीएसटी|ஜிஎஸ்டி/iu],
  ['low_stock', /\b(?:(?:is|are|what['’]?s)\s+low|running\s+(?:low|short|out)|low\s+(?:on\s+)?stock|kam\s+(?:hai|hain|ho)|khatam)\b|(?<!\p{L})कम\s+(?:है|हैं|हो)|ख़?त्म|குறைவா/iu],
  ['supplier_payables', /\b(?:(?:do|did)\s+we\s+owe|we\s+owe|payables?|dena\s+hai)\b|देना\s+है|கொடுக்க\s+வேண்டும்/iu],
  // What is due from a supplier, or on an order, is something else.
  ['customer_dues', /^(?![\s\S]*(?:\b(?:suppliers?|vendors?|purchases?|p\.?o\.?s?|orders?|deliver\w*|maal)\b|सप्लायर|ऑर्डर|माल|சப்ளைய|ஆர்டர்))[\s\S]*(?:\b(?:owes?|dues?|overdue|outstanding|ba+ki|udha+r)\b|बाकी|उधार|பாக்கி)/iu],
  ['top_selling', /\b(?:(?:top|best|most)[\s-]+(?:sell\w*|sold)|(?:sold|sells?)\s+(?:the\s+)?(?:most|best)|sabse\s+(?:zya+da|jya+da)\b[^?\n]*\bbik\w*)|सबसे\s+(?:ज़्यादा|ज़्यादा|ज्यादा|अधिक)[^?\n]*बिक|அதிகம்\s+விற்/iu],
  ['sales_overview', /\b(?:sales?(?!\s+orders?)|sold|bik(?:a|i|ri)|revenue)\b|बिक्री|बिका|விற்பனை/iu],
];
const toolIn = (question: string): string | undefined => TOOL_OF.find(([, pattern]) => pattern.test(question))?.[0];
/** "And for Pune?", "புனேவில்?": does not say itself what it asks for. */
const goesOn = (question: string): boolean => /^\P{L}*(?:and|aur|what\s+about|how\s+about|और)(?![\p{L}\p{M}])/iu.test(question) || question.trim().split(/\s+/).length <= 2;
/** The tool of the latest of these questions that is none of those; null when it is not known or not offered: a wrong one is worse than none. */
export function toolOf(questions: readonly string[], offered: readonly string[]): string | null {
  const question = [...questions].reverse().find((one) => toolIn(one) || !goesOn(one));
  const tool = question && toolIn(question);
  return tool && offered.includes(tool) ? tool : null;
}

/** The reply asks the person for something, with a question mark or without: "I need to know which supplier", "supplier bataiye", "எந்த சப்ளையர் என்று சொல்லுங்கள்". */
const ASKS_BACK = [
  /[?？]/,
  /\b(?:need\s+to\s+know|(?:please|kindly)\s+(?:tell|provide|specify|share|give|confirm|mention|let)|let\s+me\s+know|tell\s+me|could\s+you|can\s+you\s+(?:tell|share|give|provide|confirm)|what\s+I\s+need|I\s+(?:still\s+)?need\s+(?:the|a|an|your|some|more))\b/i,
  /\b(?:bata(?:o|iye|iyega|yen|dijiye|dein|den)|bata\s+(?:do|dijiye|dein)|batana|kaun\s*s[aei]|kis\s+(?:supplier|customer|product|order)|sollunga|sollungal|entha\s+\w+)\b/i,
  /बताइए|बताइये|बताएं|बताएँ|बताओ|बता\s+(?:दें|दो|दीजिए)|कौन\s*(?:सा|सी|से)|किस\s/,
  /சொல்லுங்க|சொல்லவும்|கூறுங்க|கூறவும்|தெரிவிக்க|குறிப்பிட|எந்த\s/,
];
export const asksBack = (reply: string): boolean => ASKS_BACK.some((pattern) => pattern.test(reply));

/** Says how things stand without a figure: "nothing is low in Pune", "the same as Chennai", "sab theek hai". */
const SAYS_HOW_IT_IS =
  /\b(?:nothing|none|no\s+(?:\w+\s+)?(?:products?|items?|orders?|sales?|dues?|bills?|invoices?|stock|customers?|payments?))\b|\b(?:same|(?:is|are)\s+(?:also\s+)?(?:low|short|overdue|out\s+of\s+stock))\b|\b(?:one|two|three|four|five|six|seven|eight|nine|ten)\b[^.\n]{0,40}\b(?:left|low|due|orders?)\b|\bkuch\s+(?:bhi\s+)?(?:kam\s+)?nah?i|\bkoi\b[^.\n]{0,40}\bnah?i|\b(?:sab\s+(?:theek|thik)|wahi)\b|कुछ\s+(?:भी\s+)?(?:कम\s+)?नहीं|कोई\s[^।\n]{0,40}नहीं|सब\s+ठीक|वही|எதுவும்|ஒன்றும்|அதே/iu;
export const saysHowItIs = (reply: string): boolean => SAYS_HOW_IT_IS.test(reply);

const QUESTION = /[?？]|^\s*(?:what|how|who|when|why|which|where|is|are|does|did|kya|kitn[aei]|kab|kaun|kaise|enna|evlo|evvalavu|yaar|eppadi)\b|क्या|कितन|कब|कौन|कैसे|என்ன|எவ்வளவு|யார்|எப்படி|எப்போ/iu;
/** "Ok", "thanks, will call Kumar", "theek hai, kal dekhte hain": an answer to what was said, whatever it names. */
export const isReceived = (message: string): boolean => /^\s*(?:ok(?:ay)?|thanks?|thank\s+you|thx|th[ie]+k|acc?hh?a|shukriya|dhanyava+d|nandri|sari|seri|धन्यवाद|शुक्रिया|ठीक|अच्छा|நன்றி|சரி)(?![\p{L}\p{M}])/iu.test(message);
/** Nothing but a yes. */
const YES = /^\s*(?:(?:yes|yeah|yep|ok(?:ay)?|sure|fine|correct|right|done|please|go\s+ahead|ha+n?|ji|th[ie]+k\s+hai|sari|seri|a+ma|हाँ|हां|जी|ठीक\s+है|ஆமா|ஆம்|சரி)[\s,.!👍]*)+$/iu;
const SEES_DRAFT = /\b(?:show|see|open|where|dikha\w*|kaha+n?)\b|दिखा|कहाँ|कहां|காட்டு|எங்கே/iu;
/** "Yes", "show me the draft": to these, where the waiting draft is, is the right answer. Not to "show the draft without the ruler". */
export const goesWithTheDraft = (message: string): boolean =>
  YES.test(message) || (/\bdraft\b|ड्राफ्ट|ड्राफ़्ट|வரைவு|டிராஃப்ட்/iu.test(message) && SEES_DRAFT.test(message) && !/\d|\b(?:without|minus|but|bina|remove|add|change|only)\b|बिना|இல்லாமல்/iu.test(message));
const SMALL_TALK = /^\s*(?:(?:ok(?:ay)?|thanks?|thank\s+you|thx|hi+|hello|hey|namaste|vanakkam|bye|good\s+(?:morning|evening|night)|great|nice|super|shukriya|dhanyava+d|nandri|sir|bhai|ji|so\s+much|a\s+lot|very\s+much|धन्यवाद|शुक्रिया|नमस्ते|நன்றி|வணக்கம்)[\s,.!🙏👍]*)+$/iu;
/** A request and no question, greeting or thanks. */
export const wantsSomething = (message: string): boolean => /\p{L}/u.test(message) && (!QUESTION.test(message) || /^\s*(?:please\s+)?(?:can|could|would|will)\s+you\b/i.test(message)) && !SMALL_TALK.test(message);

/** It asks for a document: an order, a receipt, a bill, a transfer. */
const DOCUMENT = /\b(?:p\.?o\.?|s\.?o\.?|orders?|purchase|invoice|receipt|transfer|issue|quotation|write\s*-?\s*off|ma+ng(?:wa|a)\w*|bhej\s*(?:do|na)|vaang\w*|vangu\w*)\b|ऑर्डर|आर्डर|मंगवा|मँगवा|भेज\s*दो|ஆர்டர்|வாங்க|அனுப்ப/iu;
export const wantsDocument = (message: string): boolean => wantsSomething(message) && DOCUMENT.test(message);

/** "This", on the page of a record, in any of the languages. */
const POINTS = /\b(?:this|it|its|here|is(?:me|mein|main|ka|ki|ke|ko|se)|ye|yeh|iska|iski|iske|yahan|idhu|ithu|idhula|ithula|idhil|ithil|inga|ingu)\b|इसमें|इसमे|इसका|इसकी|इसके|इसे|(?<!\p{L})यह(?![\p{L}\p{M}])|(?<!\p{L})ये(?![\p{L}\p{M}])|यहां|यहाँ|இது|இதில்|இதுல|இதன்|இதை|இதற்கு|இங்கே|இந்த/iu;
export const pointsAtThis = (message: string): boolean => POINTS.test(message);
