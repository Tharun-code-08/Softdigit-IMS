/**
 * Ask AI on the phone: the same saved chats as the website. Plain helpers, kept apart from the screen so they can be
 * tested: the server's shapes, how an answer is drawn, what a draft card allows, and the words for the allowance.
 */

export type ChatSummary = { id: string; title: string; updatedAt: string; source?: 'app' | 'whatsapp' };
export type ChatPage = { chats: ChatSummary[]; nextCursor: string | null };

/** How a turn ended; `pending` is still being answered. */
export type ChatOutcome = 'pending' | 'complete' | 'blocked' | 'failed' | 'stopped';

export type ReportReason = 'harmful' | 'wrong_numbers' | 'didnt_answer' | 'too_long' | 'other';
export type ReplyFeedback = { value: 'up' | 'down'; reason: ReportReason | null };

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
  /** Present for a list read from a photo, a file or words. The phone does not show its lines yet. */
  list?: unknown;
};

export type ChatDetail = {
  chat: { id: string; title: string; readOnly?: boolean };
  messages: ChatMessage[];
  draft: AssistantDraft | null;
};

/** The person's own monthly AI allowance, as a share. Never money. */
export type AssistantUsage = { percentUsed: number; state: 'ok' | 'near' | 'reached'; resetsAt: string };

export type ReplyStatus = 'ok' | 'blocked' | 'not_configured' | 'quota_reached' | 'failure' | 'stopped';

/** One answered (or refused) question, as the server saved it. */
export type ChatTurnReply = {
  status: ReplyStatus;
  chat: { id: string; title: string };
  turnId: string;
  userMessage: ChatMessage | null;
  /** Null when the chat was deleted while the question was being answered. */
  message: ChatMessage | null;
  draft: AssistantDraft | null;
  usage?: AssistantUsage;
};

export type AssistantDecision = { status: AssistantDraft['status']; reply: string; message?: ChatMessage | null };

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
  if (path.length > 200 || !/^\/[A-Za-z0-9/_-]*$/.test(path)) return undefined;
  // The phone calls stock counts "stock-count"; the website calls them "stocktakes" and has no review page of its own.
  return path.replace(/^\/stock-count(?=\/|$)/, '/stocktakes').replace(/^(\/stocktakes\/[^/]+)\/review$/, '$1');
}

// --------------------------------------------------------------------------------------------------- draft cards

/** Drafts that issue an invoice, write stock off or remove a product are approved on the website for now. */
const WEBSITE_ONLY_TYPES = new Set(['sales.create_invoice', 'inventory.write_off', 'catalog.remove_product']);
const FILE_IMPORT_TYPE = 'data_import.confirm';
// A product change that switches the product off counts as removing it. The card carries only the words, so this is the
// server's line in catalog-write-tools.service.ts: change it there too.
const SWITCHES_PRODUCT_OFF = /^- Deactivate the product$/m;

export type DraftGate = { approve: boolean; cancel: boolean; note: string };

/** What the phone lets a person do with a draft, and the one sentence under its buttons. */
export function draftGate(draft: Pick<AssistantDraft, 'type' | 'status' | 'stepUp' | 'list' | 'summary'>): DraftGate {
  if (draft.status === 'FAILED') return { approve: false, cancel: false, note: 'This list stopped part way. Carry it on from the website.' };
  if (draft.list !== undefined || draft.type.startsWith('reading.')) {
    return { approve: false, cancel: true, note: 'Lists are checked line by line and approved on the website.' };
  }
  if (draft.type === FILE_IMPORT_TYPE) return { approve: false, cancel: true, note: 'File imports are approved on the website.' };
  if (WEBSITE_ONLY_TYPES.has(draft.type) || (draft.type === 'catalog.update_product' && SWITCHES_PRODUCT_OFF.test(draft.summary))) {
    return { approve: false, cancel: true, note: 'This one is approved on the website, not on the phone yet.' };
  }
  return {
    approve: true,
    cancel: true,
    note: draft.stepUp ? 'This records money. You’ll confirm it’s you before it’s saved.' : 'Nothing is saved until you approve. Ask in the chat to change it.',
  };
}

/** A card is on screen while the draft waits, and for a list that stopped part way. */
export function shownDraft(draft: AssistantDraft | null | undefined): AssistantDraft | null {
  if (!draft) return null;
  return draft.status === 'WAITING_APPROVAL' || (draft.status === 'FAILED' && draft.list !== undefined) ? draft : null;
}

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
