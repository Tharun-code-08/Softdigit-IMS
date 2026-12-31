/**
 * Decision parsing for pending-task replies. Deliberately anchored so a
 * message that merely CONTAINS "yes" (e.g. "yes but change the qty to 25")
 * is NOT a decision — it falls through to the AI with the draft in context,
 * which is how the "edit" approval verb works.
 */
export type ApprovalDecision = 'approve' | 'reject';

const APPROVE_RE =
  /^(?:approve|approved|yes|confirm|confirmed|ok|okay|sure|proceed|go ahead|do it|👍|✅)(?:\s+(?:it|that|task))?(?:\s*#?\d+)?\s*[.!]*$/i;

const REJECT_RE =
  /^(?:reject|rejected|no|cancel|cancelled|canceled|stop|discard|dismiss|never mind|nevermind|❌)(?:\s+(?:it|that|task))?(?:\s*#?\d+)?\s*[.!]*$/i;

/**
 * The same said in Hindi, Tamil or a few more words of English. The whole message must be this: "haan 20 kar do" is a change, not a yes.
 * Taken only while a complete draft waits and the last message asked for its approval (see `TaskFlowService.decide`).
 */
const APPROVE_WORDS =
  /^(?:(?:ok|okay|yes|haan|ha|han|sari|seri|theek hai|thik hai|done|fine|good|correct|super|perfect|approve|confirm|go ahead|ஓகே|சரி|ஆமா|ஆமாம்|हाँ|हां|ठीक है)(?:\s+(?:sir|bro|da|pa|ji|boss|please|pls|approve|approved|confirm|panni?du|pannu|pannunga|kar do|kardo|karo|do it|it|this|all))*)\s*[.!👍✅]*$/iu;
const REJECT_WORDS =
  /^(?:(?:no|nahi|nahin|vendam|venda|வேண்டாம்|नहीं|do(?:n['’]?t| not) (?:want|need)|not needed|nahi chahiye|delete|remove|cancel|discard|drop|rehne do|vidu|leave it)(?:\s+(?:sir|bro|da|pa|ji|it|this|that|all|draft|order|please|pls|thanks|chahiye|kar do|kardo|panni?du))*)\s*[.!]*$/iu;

export function parseSpokenDecision(text: string): ApprovalDecision | null {
  const said = (text ?? '').trim().replace(/\s+/g, ' ');
  if (!said || said.length > 40) return null;
  if (REJECT_WORDS.test(said)) return 'reject';
  return APPROVE_WORDS.test(said) ? 'approve' : null;
}

export function parseDecision(text: string): ApprovalDecision | null {
  const trimmed = (text ?? '').trim();
  if (!trimmed) return null;
  if (APPROVE_RE.test(trimmed)) return 'approve';
  if (REJECT_RE.test(trimmed)) return 'reject';
  return null;
}

/** The task number a decision names ("approve #421"), if any. */
export function decisionTaskNumber(text: string): number | null {
  // Linear scan (no regex) over the user's text: trailing ".!" and spaces,
  // then the digits before them.
  const value = (text ?? '').trim();
  let end = value.length;
  while (end > 0 && '.! '.includes(value[end - 1])) end -= 1;
  let start = end;
  while (start > 0 && value[start - 1] >= '0' && value[start - 1] <= '9') start -= 1;
  if (start === end || end - start > 9) return null;
  return Number(value.slice(start, end));
}
