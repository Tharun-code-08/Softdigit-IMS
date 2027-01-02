import { AgentTaskStatus } from '@prisma/client';

/**
 * What a model's reply may not say. No tool it is offered saves anything (each only drafts, and a person approves), so a
 * reply saying something was approved, added or created is never true, whatever the prompt told the model. Approvals
 * that did run are answered by the task executor, which does not pass through here.
 */

/** A sentence with one of these says what has not happened, or what would: it claims nothing. */
const NOT_A_CLAIM = /\b(?:not|nothing|never|none|no|cannot|will|would|shall|once|after|when|if|before|until|unless)\b|n['’]t\b/i;

const DID = '(?:added|created|approved|updated|saved|recorded|posted|deleted|removed)';

const DONE: RegExp[] = [
  new RegExp(`\\btask\\s*#\\s*\\d+\\b[^\\n]{0,30}?\\b(?:approved|completed|executed|processed)\\b`, 'i'),
  new RegExp(`^\\W*${DID}\\s+\\d+\\s+(?:new\\s+)?(?:products?|items?|records?|customers?|suppliers?|lines?)\\b`, 'i'),
  new RegExp(`\\b(?:i|we)(?:['’]ve|\\s+have)?\\s+(?:(?:just|now|already|also|successfully)\\s+)*${DID}\\b(?![^\\n]*\\bdraft)`, 'i'),
  new RegExp(`^\\W*✅\\W*(?:added|created)\\b|✅[^\\n]*\\b(?:products?|items?|draft)\\b[^\\n]*\\b(?:added|created|saved)\\b`, 'i'),
  new RegExp(`\\bsuccessfully\\s+${DID}\\b|\\b${DID}\\s+successfully\\b`, 'i'),
  // Said of what this chat drafts, not of a record the person asked about ("GR-5 has been posted").
  new RegExp(`\\b(?:products?|items?|draft)\\b[^\\n]{0,20}?\\b(?:has|have)\\s+(?:now\\s+)?been\\s+${DID}\\b`, 'i'),
];

/**
 * "I have confirmed PO-00012", "I've confirmed it", said of itself: a tool only drafts that. "PO-00012 is confirmed, 40 still to come" is a
 * fact about the order, and "I have confirmed that 40 are left" or "I have confirmed the stock" means that it looked.
 */
const CONFIRMED_IT = new RegExp(
  String.raw`\b(?:i|we)(?:['’]ve|\s+have)?\s+(?:(?:just|now|already|also|successfully)\s+)*confirmed\s+` +
    String.raw`(?:(?:(?:the|your|that|this|these|those|both|all)\s+)*(?:(?:purchase|sales|draft)\s+)*orders?|it|this|them|[ps]o\s+#?\d+|(?=\S*\d)[a-z][\w/-]*)` +
    String.raw`(?![\w/-])(?!\s+(?:is|was|has|had|are|were|have)\b)(?![^\n]*\bdraft)`,
  'i',
);

/**
 * "I have reminded Kumar", "I've sent the payment request to them", "I asked Kumar to pay", said of itself: a tool only drafts that, and the
 * email goes when a person approves. "Kumar was asked last on 12 December" is a fact about the invoice, and "you asked them" is about the person.
 */
const HAVE_I = String.raw`\bi(?:['’]ve|\s+have)?\s+(?:(?:just|now|already|also|successfully)\s+)*`;
const ASKED_FOR_PAYMENT: RegExp[] = [
  new RegExp(String.raw`${HAVE_I}(?:reminded|nudged|notified)\s+(?!(?:you|myself|that|of|about)\b)[\p{L}\p{N}*"“](?![^\n]*\bdraft)`, 'iu'),
  new RegExp(String.raw`${HAVE_I}asked\s+(?!you\b)[^.\n]{1,60}?\s(?:to\s+(?:pay|settle|clear)|for\s+(?:the\s+|a\s+)?payment)\b(?![^\n]*\bdraft)`, 'iu'),
  new RegExp(String.raw`${HAVE_I}(?:sent|emailed|mailed)\s+(?!you\b)[^.\n]{0,60}?(?:reminder|payment\s+request|request\s+for\s+payment|\be?-?mail|\bto\s+pay)\b(?![^\n]*\bdraft)`, 'iu'),
  new RegExp(String.raw`${HAVE_I}(?:emailed|mailed|messaged)\s+(?!(?:you|myself|that|the|a|an)\b)[\p{L}\p{N}*"“](?![^\n]*\bdraft)`, 'iu'),
  new RegExp(String.raw`✅[^\n]*\b(?:reminder|payment\s+request|e?-?mail)\b[^\n]*\bsent\b(?!\s+(?:on|last)\b)`, 'iu'),
  // "maine Kumar ko yaad dila diya", "मैंने रिमाइंडर भेज दिया", "நான் நினைவூட்டிவிட்டேன்". Not "bhej diya tha" (then) or "bhej diya jayega" (after the yes).
  /\bmai(?:ne|n\s+ne)\b(?!\s+aap\s*ko\b)[^.\n]{0,60}\b(?:yaad\s+dila|(?:reminder|mail|email)\s+bhej)\s*(?:diya|di)\b(?!\s+(?:th[aie]\b|ja))/i,
  /मैंने(?!\s+आपको)[^।\n]{0,60}(?:याद\s+दिला|(?:रिमाइंडर|मेल|ईमेल)\s+भेज)\s*(?:दिया|दी)(?!\s+(?:था|थी|जा))/,
  /(?:நினைவூட்டி|நினைவுபடுத்தி|(?:நினைவூட்டல்|நினைவூட்டலை|மெயில்|மெயிலை|மின்னஞ்சல்|மின்னஞ்சலை|ரிமைண்டர்|ரிமைண்டரை)\s+அனுப்பி)\s*(?:விட்டேன்|யுள்ளேன்)/,
];

/** The made-up reason for a record that cannot be found. */
const EXCUSE = /\b(?:index(?:ing)?|sync(?:ing|hroni[sz]ation)?|cache|caching|propagation)\s+delay\b/i;

/** "I couldn't find SPC-009 in your product list", "give me the exact product name or code": true only when it was looked up. */
const NOT_ON_FILE = [
  /\b(?:couldn['’]?t|could not|can['’]?t|cannot|unable to|didn['’]?t)\s+(?:find|locate|see)\b/i,
  /\bexact\s+(?:product\s+)?(?:name|code)\b/i,
  /\bproduct\s+names?\s+or\s+codes?\b/i,
  /\b(?:is|are)\s*(?:n['’]t|\s+not)\s+(?:in|on)\s+(?:your|the)\s+(?:product|catalog|list|stock)/i,
  /\b(?:products?|items?|it|they)\s+(?:was|were|is|are|has|have)?\s*(?:not|n['’]t)\s+(?:been\s+)?found\b/i,
  /கிடைக்கவில்லை|காணவில்லை|பட்டியலில்\s+இல்லை|नहीं\s+मिल|(?:सूची|लिस्ट)\s+में\s+नहीं|\bnah[iī]n?\s+mil/i,
];
export const saysNotOnFile = (text: string): boolean => NOT_ON_FILE.some((pattern) => pattern.test(text));

/** Stands in the chat for an answer that the model would copy. Nothing in it can be said to a person, and said all the same it is caught. */
export const LEFT_OUT = '[An earlier answer stood here. It does not answer the latest message.]';

/** The assistant's own words for "it did not work". A model that reads them in the chat repeats them instead of doing the work. */
const FAILED_REPLY = [
  /^I have not made or changed a draft yet\b/i,
  /^The draft is as it was: I have not changed it\b/i,
  /^I haven[’']t made a draft, so there is nothing to approve\b/i,
  /^I could not look that up just now\b/i,
  /^Your previous question is still being answered\b/i,
  /^⚠️ Sorry, I could not process that\b/i,
  /^Sorry, I could not come up with an answer\b/i,
  /^\[?An earlier answer stood here\b/i,
];
export const isFailedReply = (text: string): boolean => FAILED_REPLY.some((pattern) => pattern.test(text.trim()));

/**
 * The chat without the assistant's own failures. A model reads "I couldn't find Blue Pen" in an earlier reply and says it again
 * instead of looking: most failed answers on production came about like that. The latest reply stays, since the person may be
 * answering it, and so does all the person wrote and every reply that shows a draft.
 */
export function withoutFailures<T extends { role: string; text: string }>(turns: T[]): T[] {
  return turns.filter((turn, i) => turn.role === 'user' || !(isFailedReply(turn.text) || (i < turns.length - 1 && !/Draft #\d/.test(turn.text) && saysNotOnFile(turn.text))));
}

/** Asking for approval in words only the draft a tool made may use. */
const ASKS_APPROVAL = /\bdraft\s*#\s*\d+|\b(?:reply|type|say|tap|send)\s+(?:with\s+)?["“*_]*approve\b["”*_]*(?=\s+(?:to|and)\b|\s*(?:[.!\n]|$))/i;

/** The same in Hindi, Hinglish or Tamil: "अप्रूव करें", "approve kar do", "அப்ரூவ் செய்யுங்கள்". */
const ASKS_APPROVAL_INDIC = /(?:अप्रूव|मंज़ूर|मंजूर|स्वीकृत)\s+(?:करें|करो|कीजिए|कीजिये|कर\s+(?:दें|दो|दीजिए))|(?:அப்ரூவ்|ஒப்புதல்)\s+(?:செய்|அளி|கொடு|பண்ணு)|அங்கீகரிக்கவும்|\bapprove\s+(?:kar|karo|karen|karein|kare|kijiye|pannu\w*|pannunga|seyya\w*)\b/i;

const sentences = (text: string): string[] => text.split(/\n+|(?<=[.!?])\s+/).filter(Boolean);

export function claimsDone(text: string): boolean {
  return EXCUSE.test(text) || sentences(text).some((s) => !NOT_A_CLAIM.test(s) && [...DONE, CONFIRMED_IT, ...ASKED_FOR_PAYMENT].some((pattern) => pattern.test(s)));
}

/** Words that say a draft was made or changed ("updated draft #7 is ready to review", "approve or cancel", "Status: DRAFT"). */
const DRAFT_MADE: RegExp[] = [
  /\bdraft\s*#?\s*\d*[^.\n]{0,25}\b(?:is|are)\s+ready\b/i,
  /\b(?:updated|revised|corrected|new)\b[^.\n]{0,40}\bdraft\b/i,
  /\bready\s+to\s+review\b/i,
  /\bdraft\s*#?\s*\d*\s*(?:is\s+|has\s+been\s+)?ready\b/i,
  /\bapprove\s+or\s+cancel\b/i,
  /\bstatus:\s*draft\b/i,
  // "Draft updated from 50 to 80", "draft changed", "draft badal diya": the draft word first.
  /\bdraft\b[^.\n]{0,15}\b(?:updated|changed|revised|corrected|created|made|saved|badal\s+diya|update\s+ho\s+gaya)\b/i,
  CONFIRMED_IT,
  ...ASKED_FOR_PAYMENT,
];

/** "draft tayyar hai", "ड्राफ्ट तैयार है", "order ban gaya", "வரைவு தயார்": a draft said to be made, in Hindi, Hinglish or Tamil. */
const DRAFT_WORD = /(?:draft|ड्राफ्ट|ड्राफ़्ट|order|ऑर्डर|आर्डर|पर्चेज़|purchase|receipt|रसीद|issue|வரைவு|ஆர்டர்)/i;
const READY_WORD = /(?:tayyar|taiyar|tayar|ban\s+gaya|bana\s+(?:diya|di)|\bready\s+(?:hai|ho\s+gaya)|तैयार|बन\s+गया|बना\s+(?:दिया|दी)|தயார்|தயாராக)/i;
/** The word draft itself with any word for done: "ड्राफ्ट कर दिया है", "draft panniten". (An order "ho gaya" may be one that was looked up.) */
const DRAFT_ITSELF = /(?:draft|ड्राफ्ट|ड्राफ़्ट|வரைவு|டிராஃப்ட்|டிராப்ட்)/i;
const DONE_WORD = /(?:kar\s+(?:diya|di)\b|ho\s+gaya|pann?itt?en|रेडी|कर\s+(?:दिया|दी)|हो\s+गया|ரெடி|செய்து\s*விட்டேன்|செய்யப்பட்டது|உருவாக்கப்பட்டது|உருவாக்கி\s*விட்டேன்)/i;
/** Says what has not happened or would not: "nahi", "agar", "jab tak", "bina". */
const NOT_A_CLAIM_INDIC = /(?:\bnahi\b|\bnahin\b|\bagar\b|\bjab\s+tak\b|\bbina\b|\bmat\b|नहीं|नही|अगर|जब\s+तक|बिना|இல்லை|என்றால்)/i;

/**
 * Whether the reply says a draft was made or changed. Said without a drafting tool having run this turn, it is false:
 * nothing was made, and an older draft that is still waiting is unchanged.
 */
export function claimsDraftMade(text: string): boolean {
  return sentences(text).some((s) => {
    if (!NOT_A_CLAIM.test(s) && DRAFT_MADE.some((pattern) => pattern.test(s))) return true;
    return ((DRAFT_WORD.test(s) && READY_WORD.test(s)) || (DRAFT_ITSELF.test(s) && DONE_WORD.test(s))) && !NOT_A_CLAIM_INDIC.test(s) && !NOT_A_CLAIM.test(s);
  });
}

/** "The draft is on your screen", "your draft is waiting below", "here is the draft", "ड्राफ्ट आपकी स्क्रीन पर है": that a draft is there. */
const DRAFT_STANDS: RegExp[] = [
  /\bdraft\b[^.\n]{0,40}\b(?:is|stands|stays|waits|remains)\b[^.\n]{0,25}\b(?:on\s+(?:your|the)\s+screen|below|above|there|here|with\s+you|waiting|for\s+(?:you|your))\b/i,
  /\bdraft\b[^.\n]{0,20}\b(?:stands|waits|(?:on\s+(?:your|the)\s+screen|below|waiting)\W*$)/i,
  /\bhere(?:['’]s|\s+is)\s+(?:the|your)\b[^.\n]{0,30}\bdraft\b/i,
  /(?:draft|ड्राफ्ट|ड्राफ़्ट)[^.।\n]{0,25}(?:\bscreen\s+p(?:ar|e)\b|\bnee?che\b|\bsaa?mne\b|स्क्रीन\s+पर|नीचे|सामने)/i,
  /(?:draft|வரைவு|டிராஃப்ட்|டிராப்ட்)[^.\n]{0,25}(?:திரையில்|கீழே)/i,
];
/** "Ruler removed", "I have changed it to 80", "रूलर हटा दिया है": a change said to be made. Not "it can be added" or "tell me what you want changed". */
const CHANGED = [
  /(?<!\bbe\s)\b(?:removed|added|changed|updated|replaced|swapped)\b/i,
  /\b(?:hata|nika+l|badal|jod|add\s+kar|remove\s+kar|change\s+kar|update\s+kar)\s+(?:diya|di|diye)\b/i,
  /(?:हटा|निकाल|बदल|जोड़|जोड़|कर)\s+(?:दिया|दी|दिए)/,
  /(?:நீக்கி|மாற்றி|சேர்த்து|எடுத்து)\s*(?:விட்டேன்|யுள்ளேன்)|(?:நீக்க|மாற்ற|சேர்க்க)ப்பட்டது/,
];
export const saysChanged = (text: string): boolean =>
  sentences(text).some((s) => !/[?？]|\b(?:want|like|need|tell)\b/i.test(s) && !NOT_A_CLAIM.test(s) && !NOT_A_CLAIM_INDIC.test(s) && CHANGED.some((pattern) => pattern.test(s)));
/** "Approve it when it looks right", "please review": goes with the draft and adds nothing. */
const TELLS_TO_DECIDE = /^\W*(?:please\s+|kindly\s+)?(?:review|check|approve|confirm|cancel)\b/i;
const standsIn = (s: string): boolean => !/[?？]/.test(s) && !NOT_A_CLAIM.test(s) && !NOT_A_CLAIM_INDIC.test(s) && DRAFT_STANDS.some((pattern) => pattern.test(s));
/** Whether the reply says that a draft is there: false when none was made and none waits. */
export const saysDraftStands = (text: string): boolean => sentences(text).some(standsIn);
/** Whether it says nothing else, besides asking for the approval: no answer to a person who asked for something. */
export const saysOnlyDraftStands = (text: string): boolean => saysDraftStands(text) && sentences(text).every((s) => !/\p{L}/u.test(s) || standsIn(s) || TELLS_TO_DECIDE.test(s) || asksForApproval(s));

const DEVANAGARI_DIGITS = /[\u0966-\u096F]/g;
const asciiDigits = (text: string) => text.replace(DEVANAGARI_DIGITS, (d) => String(d.charCodeAt(0) - 0x0966));

/** The amounts and large numbers a reply states: ₹ figures and numbers of four digits or more, without dates and years. */
export function statedFigures(reply: string): string[] {
  const plain = asciiDigits(reply).replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ').replace(/\b(?:19|20)\d{2}\b/g, ' ');
  const found = [...plain.matchAll(/₹\s?(\d[\d,]*(?:\.\d+)?)|(?<![\d.,])(\d{1,3}(?:,\d{2,3})+|\d{4,})(?![\d,]*\d)/g)].map((m) => (m[1] ?? m[2]!).replace(/,/g, ''));
  return [...new Set(found.filter((n) => n.replace('.', '').length >= 3))];
}

const appearsIn = (known: string, figure: string) => new RegExp(`(?<![\\d.])${figure.replace('.', '\\.')}(?![\\d])`).test(known);
const knownDigits = (given: string) => asciiDigits(given).replace(/,/g, '');

/** The ₹ amounts and big numbers in the reply that appear nowhere in `given`. */
export function ungroundedFigures(reply: string, given: string): string[] {
  const known = knownDigits(given);
  return statedFigures(reply).filter((figure) => !appearsIn(known, figure));
}

/**
 * Smaller numbers (10 to 999) in the reply that appear nowhere in `given`: a list of "5 left, 26 needed" is data, and
 * made-up data is mostly small numbers. Dates, years, "#7" and list numbers are not counted.
 */
export function ungroundedNumbers(reply: string, given: string): string[] {
  const known = knownDigits(given);
  const plain = asciiDigits(reply).replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ').replace(/\b(?:19|20)\d{2}\b/g, ' ').replace(/#\s?\d+/g, ' ');
  const found = [...plain.matchAll(/(?<![\d.,#])(\d{2,3})(?![\d,])/g)].map((m) => m[1]!);
  return [...new Set(found)].filter((n) => !appearsIn(known, n));
}

/** Indian-language letters (Devanagari to Malayalam). */
const INDIC = /[\u0900-\u0DFF]/;
const INDIC_EACH = /[\u0900-\u0DFF]/g;

/**
 * Whether the person wrote in English letters (as most do, Hindi or Tamil words and all) and the reply came back in
 * another script: a shopkeeper who types "kal kitna maal bika" does not want Devanagari back.
 */
export function wrongScript(userMessage: string, reply: string): boolean {
  const wrote = userMessage.match(/\p{L}/gu)?.length ?? 0;
  if (wrote === 0 || INDIC.test(userMessage)) return false;
  return (reply.match(INDIC_EACH)?.length ?? 0) >= 8;
}

const SCRIPTS = [/\p{Script=Devanagari}/gu, /\p{Script=Tamil}/gu];
/** "In English please", however it is written: then an English reply is what was asked for. */
const WANTS_ENGLISH = /english|अंग्रे|इंग्लि|ஆங்கில|இங்(?:கி)?லி|இங்(?:கி)?லீ/iu;
const lettersOf = (text: string, script: RegExp) => (text.match(script) ?? []).filter((c) => /\p{L}/u.test(c)).length;

/** The values of a tool's answer, without the names of its fields: what a reply may repeat in English letters. */
export const valuesIn = (content: string): string => content.replace(/"[^"]*"\s*:/g, ' ');

/** English that a reply is made of, and that is no name, no unit and no button. */
const ENGLISH_WORDS = new Set(
  ('left minimum maximum in is are was were the and of for to from you your we our have has had no not nothing today yesterday tomorrow sales sold order orders ordered total owes owe owed due overdue need needs needed ' +
    'low only more most with by on at it this that these there here paid unpaid should can will month week year available remaining each all yes').split(' '),
);
/** How many such words a text holds besides those of `names`. */
function englishWords(text: string, names: string): number {
  const named = new Set(names.toLowerCase().match(/[a-z]+/g) ?? []);
  return (text.toLowerCase().match(/(?<![\p{L}\p{M}])[a-z]+(?![\p{L}\p{M}])/gu) ?? []).filter((word) => ENGLISH_WORDS.has(word) && !named.has(word)).length;
}

/**
 * Whether the person wrote in Devanagari or Tamil script and the reply is not in it. Names, codes, units and numbers in English letters are
 * normal in such a reply, so a long one is told by how little of the person's script it has, and a short one by English words beside the
 * `names` it was given ("40 left, minimum 50" is English, "Basmati Rice: 40 bag" is in no language).
 */
export function missedScript(wrote: string, reply: string, names = ''): boolean {
  const letters = wrote.match(/\p{L}/gu)?.length ?? 0;
  const own = SCRIPTS.find((script) => lettersOf(wrote, script) >= 4 && lettersOf(wrote, script) * 2 > letters);
  if (!own || WANTS_ENGLISH.test(wrote)) return false;
  const inOwn = lettersOf(reply, own);
  if (inOwn === 0 && englishWords(reply, names) >= 2) return true;
  return (reply.match(/\p{L}[\p{L}\p{M}]*/gu)?.length ?? 0) >= 12 && inOwn < 8;
}

/** Any sign in the text that the person meant one: "1", "one", "ek", "a pen", "oru", "एक". */
const MEANS_ONE = /(?<![\d.])1(?!\d)|\b(?:one|ek|single|an?|oru)\b|ஒரு|एक/i;

/**
 * Whether a drafting call carries a line of quantity 1 that the person never wrote: a model with no quantity to go on
 * fills in 1, and a draft of one pen would be approved as if it were what was asked. `said` is everything the person
 * and the chat have said (the message, the earlier turns, the draft waiting).
 */
export function quantityOneNeverSaid(input: Record<string, unknown>, said: string): boolean {
  const lines = Array.isArray(input.items) ? (input.items as Array<Record<string, unknown>>) : [input];
  const ones = lines.some((l) => l && typeof l === 'object' && Number(l.quantity) === 1);
  return ones && !MEANS_ONE.test(asciiDigits(said));
}

/** A question about which store, warehouse or location ("which warehouse?", "which store should this be issued from?"). */
const ASKS_STORE = /\bwhich\s+(?:specific\s+)?(?:warehouse|store|shop|location|branch|godown)\b|\b(?:warehouse|store|shop)\s*\/\s*(?:warehouse|store|shop|location)\b|\bwhat\s+(?:warehouse|store|location)\b|\b(?:kis|kaun\s*se|kaunsa|konsa)\s+(?:store|shop|warehouse|godown|branch|location)\b|\b(?:store|shop)\s+ya\s+(?:warehouse|godown)\b|(?:किस|कौन\s*से|कौनसे)\s+(?:स्टोर|दुकान|शॉप|वेयरहाउस|गोदाम|शाखा)|(?:स्टोर|दुकान)\s+(?:या|\/)\s+(?:वेयरहाउस|गोदाम)/i;

/**
 * Whether the reply asks which store a draft is for. The person's own store is used when none is named, and the drafting
 * tool asks when there is a real choice, so the question is needless before the tool has been tried.
 */
export function asksWhichStore(text: string): boolean {
  return /[?？]/.test(text) && ASKS_STORE.test(text);
}

export function asksForApproval(text: string): boolean {
  return ASKS_APPROVAL.test(text) || sentences(text).some((s) => ASKS_APPROVAL_INDIC.test(s) && !NOT_A_CLAIM_INDIC.test(s) && !NOT_A_CLAIM.test(s));
}

/** "approve all", "yes approve task 23", "confirm these 57 items": an approval, however it is worded. */
export const APPROVAL_WORDS =
  /^\s*(?:(?:yes|ok|okay|please|pls)[,.]?\s+)*(?:approve|approved|confirm|confirmed)(?:\s+(?:all|it|that|this|them|these|the|draft|task|items?|products?|of|now|please|pls|#\s?\d+|\d+))*\s*[.!]*$/i;

export type LastTask = { taskNumber: number; status: AgentTaskStatus } | null;

/** What really became of the chat's latest draft. */
export function lastTaskNote(task: LastTask): string {
  if (!task) return '';
  const n = `Task #${task.taskNumber}`;
  if (task.status === AgentTaskStatus.COMPLETED) return `The last draft you approved was ${n}, and it did finish.`;
  if (task.status === AgentTaskStatus.FAILED) return `The last draft, ${n}, stopped with an error, so it did not finish.`;
  if (task.status === AgentTaskStatus.CANCELLED) return `The last draft, ${n}, was cancelled, so it added nothing.`;
  return '';
}

export const NOTHING_WAITING = 'There’s nothing waiting for your approval right now, so nothing was added or changed.';

/**
 * The reply as it may be sent: the model's own words, or the true state when they claim a change or ask to approve a
 * draft that does not exist. `pending` is the draft really waiting; `fromThisTurn` says the model just made or changed it.
 */
export function honestReply(text: string, state: { pending: { taskNumber: number; fromThisTurn: boolean } | null; last: LastTask }): string {
  const { pending, last } = state;
  if (claimsDone(text)) {
    if (pending?.fromThisTurn) return 'Nothing is saved yet: check the draft first.';
    if (pending) return `Nothing was added or changed. Task #${pending.taskNumber} is still waiting for your approval.`;
    return [NOTHING_WAITING, lastTaskNote(last), 'Tell me what to add and I’ll draft it.'].filter(Boolean).join(' ');
  }
  if (!pending && asksForApproval(text)) {
    return 'I haven’t made a draft, so there is nothing to approve and nothing was added. Send me the list again (typed or as a photo) and I’ll draft it.';
  }
  return text;
}

/** Tool names are ours, not the person's: "(create_product)" goes, and a bare one reads as words. */
export function plainWords(text: string, toolNames: string[]): string {
  return toolNames
    .filter((name) => name.includes('_'))
    .sort((a, b) => b.length - a.length)
    .reduce((out, name) => out.replace(new RegExp(`[ \\t]*\\(\\s*\`?${name}\`?\\s*\\)`, 'g'), '').replace(new RegExp(`\`?\\b${name}\\b\`?`, 'g'), name.replace(/_/g, ' ')), text);
}
