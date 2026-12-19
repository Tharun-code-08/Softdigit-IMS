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

/** The made-up reason for a record that cannot be found. */
const EXCUSE = /\b(?:index(?:ing)?|sync(?:ing|hroni[sz]ation)?|cache|caching|propagation)\s+delay\b/i;

/** Asking for approval in words only the draft a tool made may use. */
const ASKS_APPROVAL = /\bdraft\s*#\s*\d+|\b(?:reply|type|say|tap|send)\s+(?:with\s+)?["“*_]*approve\b["”*_]*(?=\s+(?:to|and)\b|\s*(?:[.!\n]|$))/i;

const sentences = (text: string): string[] => text.split(/\n+|(?<=[.!?])\s+/).filter(Boolean);

export function claimsDone(text: string): boolean {
  return EXCUSE.test(text) || sentences(text).some((s) => !NOT_A_CLAIM.test(s) && DONE.some((pattern) => pattern.test(s)));
}

/** Words that say a draft was made or changed ("updated draft #7 is ready to review", "approve or cancel", "Status: DRAFT"). */
const DRAFT_MADE: RegExp[] = [
  /\bdraft\s*#?\s*\d*[^.\n]{0,25}\b(?:is|are)\s+ready\b/i,
  /\b(?:updated|revised|corrected|new)\b[^.\n]{0,40}\bdraft\b/i,
  /\bready\s+to\s+review\b/i,
  /\bdraft\s*#?\s*\d*\s*(?:is\s+|has\s+been\s+)?ready\b/i,
  /\bapprove\s+or\s+cancel\b/i,
  /\bstatus:\s*draft\b/i,
];

/**
 * Whether the reply says a draft was made or changed. Said without a drafting tool having run this turn, it is false:
 * nothing was made, and an older draft that is still waiting is unchanged.
 */
export function claimsDraftMade(text: string): boolean {
  return sentences(text).some((s) => !NOT_A_CLAIM.test(s) && DRAFT_MADE.some((pattern) => pattern.test(s)));
}

/** A question about which store, warehouse or location ("which warehouse?", "which store should this be issued from?"). */
const ASKS_STORE = /\bwhich\s+(?:specific\s+)?(?:warehouse|store|shop|location|branch|godown)\b|\b(?:warehouse|store|shop)\s*\/\s*(?:warehouse|store|shop|location)\b|\bwhat\s+(?:warehouse|store|location)\b/i;

/**
 * Whether the reply asks which store a draft is for. The person's own store is used when none is named, and the drafting
 * tool asks when there is a real choice, so the question is needless before the tool has been tried.
 */
export function asksWhichStore(text: string): boolean {
  return text.includes('?') && ASKS_STORE.test(text);
}

export function asksForApproval(text: string): boolean {
  return ASKS_APPROVAL.test(text);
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
