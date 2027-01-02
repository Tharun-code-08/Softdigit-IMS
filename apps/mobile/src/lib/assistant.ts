/**
 * Ask AI on the phone: the same saved chats as the website. Plain helpers, kept apart from the screen so they can be
 * tested: the server's shapes, how an answer is drawn, what a draft card allows, and the words for the allowance.
 */

import type { MissingField } from '@/lib/assistant-fields';
import { confirmKind, type TaskRecord } from '@/lib/assistant-draft';
import type { DraftView } from '@/lib/list-draft';

export type ChatSource = 'app' | 'whatsapp';
export type ChatSummary = { id: string; title: string; updatedAt: string; source?: ChatSource };
/** The one draft of the person's that waits, whichever chat made it; `chatId` is null when no saved chat holds it. */
export type WaitingDraft = { id: string; type: string; taskNumber: number; chatId: string | null };
export type ChatPage = { chats: ChatSummary[]; nextCursor: string | null; waitingDraft?: WaitingDraft | null };

/** How a turn ended; `pending` is still being answered. */
export type ChatOutcome = 'pending' | 'complete' | 'blocked' | 'failed' | 'stopped';

export type ReportReason = 'harmful' | 'wrong_numbers' | 'didnt_answer' | 'too_long' | 'other';
export type ReplyFeedback = { value: 'up' | 'down'; reason: ReportReason | null };

/** A record that an answer names. `number`: its number, or the name of a customer, a supplier or a product. */
export type AnswerRecord = { kind: string; id: string; number: string };

export type ChatMessage = {
  id: string;
  role: 'user' | 'assistant';
  kind: 'text' | 'attachment' | 'decision';
  text: string;
  outcome: ChatOutcome;
  turnId: string | null;
  createdAt: string;
  /** A question that was asked again: when the latest attempt began. */
  askedAt?: string;
  feedback?: ReplyFeedback | null;
  /** Answered without the AI: nothing came out of the allowance. */
  instant?: boolean;
  /** Photos the reply read: the reading's number and how many are still kept. */
  photos?: { reading: number; count: number }[];
  /** A WhatsApp question that came as a picture or a file. */
  attachment?: 'image' | 'document';
  /** On a decision: the record the approved draft made. */
  record?: TaskRecord | null;
  /** The records an answer names. Not from an older server. */
  records?: AnswerRecord[];
  delivery?: 'failed';
  fromWeb?: boolean;
};

/** A draft the assistant made: nothing happens until the person approves it. */
export type AssistantDraft = {
  id: string;
  taskNumber: number;
  type: string;
  summary: string;
  /** Moves money: approving asks the phone to confirm it's you (the API client does it). */
  stepUp?: boolean;
  status: 'WAITING_APPROVAL' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
  createdAt: string;
  /** It stopped, and whether its last step saved is not known: the server will not run it again. */
  outcomeUnknown?: boolean;
  /** Present for a list read from a photo, a file or words. */
  list?: DraftView;
};

export type ChatDetail = {
  chat: { id: string; title: string; source?: ChatSource; readOnly?: boolean };
  messages: ChatMessage[];
  /** The draft of this chat. */
  draft: AssistantDraft | null;
  hasMore?: boolean;
  /** Asks for the page before this one; opaque. */
  olderCursor?: string | null;
  waitingDraft?: WaitingDraft | null;
};

/** The person's own monthly AI allowance, as a share. Never money. */
export type AssistantUsage = { percentUsed: number; state: 'ok' | 'near' | 'reached'; resetsAt: string };

/** Whether Ask AI answers, whether it reads photos, and what it takes of a paper. `photos` is not from an older server. */
export type AssistantStatus = { available: boolean; switchedOff?: boolean; readsDocuments?: boolean; photos?: { pages?: number; bytesEach?: number } };

export type ReplyStatus = 'ok' | 'blocked' | 'not_configured' | 'quota_reached' | 'failure' | 'stopped';

/** One answered (or refused) question, as the server saved it. */
export type ChatTurnReply = {
  status: ReplyStatus;
  /** With `failure` only. `busy`: another question of the person is still being answered, and this one can be asked again in a moment. Not from an older server. */
  reason?: 'busy' | 'unreadable' | 'unavailable';
  chat: { id: string; title: string };
  turnId: string;
  userMessage: ChatMessage | null;
  /** Null when the chat was deleted while the question was being answered. */
  message: ChatMessage | null;
  draft: AssistantDraft | null;
  /** The waiting draft this question's new draft dropped. */
  replacedDraft?: { taskNumber: number; type: string };
  usage?: AssistantUsage;
};

/** The pages have arrived and wait to be read: the chat has the answer later. */
export type WaitingPaperReply = { status: 'pending'; chat: { id: string; title: string }; turnId: string; userMessage: ChatMessage | null; message: null; draft: null };
/** What is answered to a paper: that it waits, or what was made of it. */
export type PaperReply = WaitingPaperReply | ChatTurnReply;

export type AssistantDecision = {
  status: AssistantDraft['status'];
  reply: string;
  message?: ChatMessage | null;
  record?: TaskRecord | null;
  /** The company's required fields that have no value yet: nothing was decided. */
  missingFields?: MissingField[];
};

export const QUESTION_MAX = 2000;

// The API answers these without using the AI (agent-platform/free-answers/data-shortcuts.service.ts and howto.ts):
// change the wording there too.
export const ASSISTANT_SUGGESTIONS = [
  'Which products are low on stock?',
  'How are sales this week?',
  'Which invoices are unpaid?',
  'How do I receive stock from a supplier?',
];

// ---------------------------------------------------------------------------------------------- drawing an answer

/** Text with **bold** or *bold* (drafts are written for WhatsApp) as pieces to style; never markup. */
export function boldSegments(text: string): { text: string; bold: boolean }[] {
  // WhatsApp's *bold* first becomes **bold** (the website's rule; no lookbehind, which older engines lack).
  const normal = text.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,:;!?]|$)/g, '$1**$2**');
  return normal
    .split(/(\*\*[^*\n]+\*\*)/g)
    .filter(Boolean)
    .map((part) => {
      const m = part.match(/^\*\*([^*\n]+)\*\*$/);
      return m ? { text: m[1], bold: true } : { text: part, bold: false };
    });
}

export type ReplyBlock = { kind: 'paragraph'; text: string } | { kind: 'item'; marker: string; text: string };

/** The website's light formatting: paragraphs, "- " and "1. " lists. Numbers stay as the server wrote them. */
export function replyBlocks(text: string): ReplyBlock[] {
  const blocks: ReplyBlock[] = [];
  for (const line of text.split('\n')) {
    const bullet = line.match(/^\s*[-•*]\s+(.*)$/);
    if (bullet) {
      blocks.push({ kind: 'item', marker: '•', text: bullet[1] });
      continue;
    }
    const numbered = line.match(/^\s*(\d{1,3})[.)]\s+(.*)$/);
    if (numbered) {
      blocks.push({ kind: 'item', marker: `${numbered[1]}.`, text: numbered[2] });
      continue;
    }
    if (line.trim()) blocks.push({ kind: 'paragraph', text: line });
  }
  return blocks;
}

/** The server's allowance answer points to file attach, which the phone does not have: that sentence is left out. */
export function phoneText(text: string): string {
  return text.replace(/\s*Attaching a spreadsheet to import still works\./, '');
}

/** An answer as plain words, for sharing and for a screen reader: no bold marks. */
export function plainText(text: string): string {
  return boldSegments(text)
    .map((part) => part.text)
    .join('');
}

const OUTCOME_LABELS: Partial<Record<ChatOutcome, string>> = { blocked: 'Declined', failed: 'Not answered', stopped: 'Stopped' };

/** The small label over an answer, or null. */
export function replyLabel(message: Pick<ChatMessage, 'outcome' | 'instant'>): string | null {
  return OUTCOME_LABELS[message.outcome] ?? (message.instant ? 'Instant answer · free' : null);
}

/** The server takes a rating or a report only on an answer given in full. */
export function canRate(message: Pick<ChatMessage, 'role' | 'kind' | 'outcome'>): boolean {
  return message.role === 'assistant' && message.kind === 'text' && message.outcome === 'complete';
}

export const REPORT_REASONS: { value: ReportReason; label: string }[] = [
  { value: 'harmful', label: 'Harmful or offensive' },
  { value: 'wrong_numbers', label: 'Wrong numbers' },
  { value: 'didnt_answer', label: 'Didn’t answer' },
  { value: 'too_long', label: 'Too long' },
  { value: 'other', label: 'Something else' },
];

// ------------------------------------------------------------------------------------------------------ the page

/**
 * The website's path for the phone screen a question was asked from, so "this" has something to point at. The server
 * ignores paths it does not know. Nothing but a plain path gets through.
 */
export function websitePage(from: string | string[] | undefined): string | undefined {
  const raw = Array.isArray(from) ? from[0] : from;
  if (!raw) return undefined;
  const path = raw.split(/[?#]/)[0].replace(/\/+$/, '') || '/';
  // Both lists of bills are one page of the phone, and the side stands in its address.
  if (path === '/accounting/bills') return /[?&]side=supplier(&|$)/.test(raw) ? '/supplier-bills' : '/invoices';
  if (path.length > 200 || !/^\/[A-Za-z0-9/_-]*$/.test(path)) return undefined;
  // The phone calls stock counts "stock-count"; the website calls them "stocktakes" and has no review page of its own.
  return path.replace(/^\/stock-count(?=\/|$)/, '/stocktakes').replace(/^(\/stocktakes\/[^/]+)\/review$/, '$1');
}

// --------------------------------------------------------------------------------------------------- draft cards

/** A file import is checked on its own pages, which the phone does not have. */
const FILE_IMPORT_TYPE = 'data_import.confirm';

export type DraftGate = {
  approve: boolean;
  cancel: boolean;
  /** A list that can be checked line by line here. */
  review: boolean;
  note: string;
};

const NO_BUTTONS = { approve: false, cancel: false, review: false };

const isList = (draft: Pick<AssistantDraft, 'type' | 'list'>) => draft.list !== undefined || draft.type.startsWith('reading.');

const approveNote = (draft: Pick<AssistantDraft, 'type' | 'stepUp' | 'list'>): string => {
  const how = confirmKind(draft);
  if (how === 'fingerprint') return 'You’ll confirm it’s you before it’s saved.';
  if (how === 'hold') return 'Press and hold Approve for a second.';
  return isList(draft) ? 'Nothing is saved until you approve.' : 'Nothing is saved until you approve. Ask in the chat to change it.';
};

/** What a person may do with a draft here, and the one sentence under its buttons. `listsOff`: switched off by the office. */
export function draftGate(draft: Pick<AssistantDraft, 'type' | 'status' | 'stepUp' | 'list' | 'outcomeUnknown'>, { listsOff = false, planEnded = false }: { listsOff?: boolean; planEnded?: boolean } = {}): DraftGate {
  if (draft.status === 'RUNNING') return { ...NO_BUTTONS, note: 'Saving…' };
  if (draft.status === 'FAILED') {
    const note = draft.outcomeUnknown
      ? 'This stopped part way, and it is not known what was saved. Check your records before making it again.'
      : 'This stopped part way. What was saved stays saved.';
    return { ...NO_BUTTONS, note };
  }
  if (draft.status !== 'WAITING_APPROVAL') return { ...NO_BUTTONS, note: '' };
  if (planEnded) return { ...NO_BUTTONS, note: 'Your plan has ended, so this cannot be approved or cancelled.' };
  if (isList(draft)) {
    if (listsOff || !draft.list) return { approve: false, cancel: true, review: false, note: 'Lists are checked line by line and approved on the website for now.' };
    const blocked = draft.list.blockers.length > 0;
    return { approve: !blocked, cancel: true, review: true, note: blocked ? 'Check the lines before you approve.' : approveNote(draft) };
  }
  if (draft.type === FILE_IMPORT_TYPE) return { approve: false, cancel: true, review: false, note: 'File imports are approved on the website.' };
  return { approve: true, cancel: true, review: false, note: approveNote(draft) };
}

/** The words beside a draft's number. */
export function draftState(draft: Pick<AssistantDraft, 'status' | 'list'>): string {
  if (draft.status === 'RUNNING') return 'saving';
  if (draft.status === 'FAILED') return 'stopped part way';
  return draft.list?.blockers.length ? 'needs fixing' : 'waiting for you';
}

/** A card is on screen while the draft waits or is being saved, and for a list that stopped part way. */
export function shownDraft(draft: AssistantDraft | null | undefined): AssistantDraft | null {
  if (!draft) return null;
  if (draft.status === 'WAITING_APPROVAL' || draft.status === 'RUNNING') return draft;
  return draft.status === 'FAILED' && draft.list !== undefined ? draft : null;
}

/** Approved and saved, or cancelled: the card has nothing more to offer. */
export const isDraftOver = ({ status }: Pick<AssistantDraft, 'status'>): boolean => status === 'COMPLETED' || status === 'CANCELLED';

// ------------------------------------------------------------------------------------------------------ allowance

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const IST_OFFSET_MS = 330 * 60_000;

/** The day in India ("1 February"): the allowance month is counted there. */
export function indiaDay(iso: string): string {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return '';
  const day = new Date(at + IST_OFFSET_MS);
  return `${day.getUTCDate()} ${MONTHS[day.getUTCMonth()]}`;
}

export function usageWords(usage: AssistantUsage): string {
  return `${usage.percentUsed}% of this month’s AI allowance used. Resets on ${indiaDay(usage.resetsAt)}.`;
}

export function limitReachedWords(usage: AssistantUsage): string {
  return `You’ve used this month’s AI allowance. It starts again on ${indiaDay(usage.resetsAt)}. Instant answers still work. Plans are managed on the website.`;
}
