import { ASK, FILLER, HINGLISH, HOW_TOS, WORDS } from './howto';
import { normalizeQuestion } from './normalize';

/**
 * What may be remembered and given to someone else. The rule of thumb: only a general question about using the app,
 * asked on its own, answered without reading any data. Everything here errs towards "do not keep it": a miss costs one
 * model call, a wrong keep shows one person's words or figures to another.
 */

export const MAX_QUESTION_CHARS = 200;
export const MAX_ANSWER_CHARS = 1_200;

export type Language = 'en' | 'hi';

/** Words that point back at the chat, so the question means nothing on its own. */
const REFERRING = /\b(it|its|that|this|these|those|them|they|their|he|she|his|her|same|again|also|above|previous|iska|uska|inka|unka|ye|yeh|wo|woh)\b/;

export function languageOf(question: string): Language {
  return HINGLISH.test(question) || /\p{Script=Devanagari}/u.test(question) ? 'hi' : 'en';
}

/** The normalised form of a question that may be kept or matched, or null. */
export function cacheableQuestion(text: string): string | null {
  if (text.length > MAX_QUESTION_CHARS || text.includes('@')) return null;
  const question = normalizeQuestion(text);
  const words = question.split(' ');
  // A digit is an invoice number, a phone number or a quantity: someone's own matter.
  if (words.length < 3 || words.length > 30 || /\p{N}/u.test(question)) return null;
  if (!ASK.test(question) && !/^(what is|what does|what are|whats the difference) /.test(question)) return null;
  if (REFERRING.test(question) || question.startsWith('and ')) return null;
  return question;
}

/** Refusals and apologies: true for one moment, not worth repeating. */
const UNHELPFUL = /^\W*(sorry|unfortunately|i (cannot|can't|am not able|do not|don't)|maaf)/i;

export function cacheableAnswer(answer: string): boolean {
  const text = answer.trim();
  if (!text || text.length > MAX_ANSWER_CHARS || UNHELPFUL.test(text)) return false;
  // Numbered steps are fine; any other digit or money sign may be a figure.
  if (/\p{N}|₹|\brs\b|\$/iu.test(text.replace(/^\s*\d{1,2}[.)]\s+/gm, ''))) return false;
  // Links, addresses, and a reply that is waiting for the person.
  return !/https?:|www\.|@/i.test(text) && !text.endsWith('?');
}

/** Words of the app and of asking, beyond the how-to library's own. */
const APP_WORDS =
  'account accounting activate add address alert all already an approve area attach automatic back backup balance bank barcode batch before below between bill billing bin box branch bulk buy buying by can cancel cash category change charge check close closing code company compliance confirm connect convert copy correct count counter create credit currency custom customer customers damage damaged data date day days default delete delivery design detail details difference discount dispatch document documents done download draft due duplicate edit eway expiry export fails field file filter find first fix for format from get give goods grn gst hide how hsn image import in inventory invite invoice invoices is issue item items keep label language last level limit link list location logo low make manage mark mean means menu message method minimum mobile mode module money month more move multiple my name need new not note notes notification number of off offer on once one only open opening option order orders other out page paid part party password pay payment payments pdf permission phone photo pick place plan point pos post previous price pricing print product products profile purchase quantity quote quotation raise rate receipt receive record refund register remove rename reorder report reports request reset restore return returns role rupee sale sales save scan screen search see select sell selling send serial set settings setup share shop show sign split start statement status step stock stop storage store subscription supplier suppliers switch tax team template term terms than then time to total track transfer turn type undo unit units update upload use used user users using variant vendor view void warehouse warranty what whatsapp when where whole why with without work workspace write year your';

/**
 * Any other word in a question (a name, a product, a place) must be in the remembered question too before its answer is
 * reused: "how do I add Ravi Stores" never answers "how do I add a customer", however close the two sound to the
 * embedding model.
 */
const VOCABULARY = new Set<string>(
  [
    ...FILLER,
    ...Object.keys(WORDS),
    ...Object.values(WORDS),
    ...HOW_TOS.flatMap((h) => [...h.keys, h.en, h.hi, h.phone.en, h.phone.hi].flatMap((s) => normalizeQuestion(s).split(' '))),
    ...APP_WORDS.split(' '),
  ].filter(Boolean),
);

/** The words of a question that are not the app's own, in a stable order. */
export function ownWords(question: string): string {
  return [...new Set(question.split(' ').filter((w) => !VOCABULARY.has(w) && !VOCABULARY.has(w.replace(/s$/, ''))))].sort().join(' ');
}
