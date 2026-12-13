/**
 * Ask AI on the phone (AI-6): the same API as the website's assistant panel. Plain helpers, kept apart from the
 * screen so they can be tested.
 */

/** A chat turn. Answers keep the signature the API gave them: unsigned turns are not trusted as history. */
export type AssistantTurn = { role: 'user' | 'assistant'; text: string; sig?: string };

/** A draft the assistant made: nothing happens until the user approves it. */
export type AssistantDraft = {
  id: string;
  taskNumber: number;
  type: string;
  summary: string;
  /** Moves money: approving asks the phone to confirm it's you (the API client does it). */
  stepUp?: boolean;
  status: 'WAITING_APPROVAL' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
  createdAt: string;
};

export type AssistantReply = {
  status: 'ok' | 'blocked' | 'not_configured' | 'quota_reached' | 'failure';
  reply: string;
  sig?: string;
  draft?: AssistantDraft | null;
};

/** A spreadsheet: a draft, still being checked, or why there is nothing to approve. */
export type AssistantFileReply = { status: 'draft' | 'checking' | 'problem'; reply: string; importId?: string; draft?: AssistantDraft | null; link?: string };
/** A photo or PDF: what the AI made of it. */
export type AssistantDocumentReply = AssistantReply & { kind: 'document' };

export type AssistantDecision = { status: AssistantDraft['status']; reply: string };

/** Most earlier turns sent with a question (the API's limit). */
export const HISTORY_LIMIT = 12;

// The API answers these without using the AI (agent-platform/free-answers/data-shortcuts.service.ts and howto.ts):
// change the wording there too.
export const ASSISTANT_SUGGESTIONS = [
  'Which products are low on stock?',
  'How are sales this week?',
  'Which invoices are unpaid?',
  'How do I receive stock from a supplier?',
];

/** The turns the API takes, with only the fields it accepts. */
export function historyForApi(turns: AssistantTurn[]): AssistantTurn[] {
  return turns.slice(-HISTORY_LIMIT).map(({ role, text, sig }) => ({ role, text, ...(sig ? { sig } : {}) }));
}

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

export type FileKind = 'spreadsheet' | 'photo' | 'pdf';

const SPREADSHEET = /\.(csv|xlsx|xls)$/i;
const MIME_BY_EXT: Record<string, string> = {
  csv: 'text/csv',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  pdf: 'application/pdf',
};
/** The server's limits: the largest import any plan takes, photos 5 MB, PDFs 10 MB. */
const LIMITS: Record<FileKind, number> = { spreadsheet: 25 * 1024 * 1024, photo: 5 * 1024 * 1024, pdf: 10 * 1024 * 1024 };

/** What a picked file is, from its name (or its type when the name has none). */
export function fileKind(name: string, mimeType?: string | null): FileKind | null {
  if (SPREADSHEET.test(name)) return 'spreadsheet';
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  const mime = (mimeType ?? MIME_BY_EXT[ext] ?? '').toLowerCase();
  if (mime === 'application/pdf') return 'pdf';
  if (['image/jpeg', 'image/png', 'image/webp'].includes(mime)) return 'photo';
  if (Object.values(MIME_BY_EXT).slice(0, 3).includes(mime)) return 'spreadsheet';
  return null;
}

export function mimeFor(name: string, given?: string | null): string {
  return given || MIME_BY_EXT[name.split('.').pop()?.toLowerCase() ?? ''] || 'application/octet-stream';
}

/** Why a picked file cannot be sent, in plain words, or null. Photos and PDFs need the server to read them. */
export function fileProblem(file: { name: string; size?: number | null; mimeType?: string | null }, readsDocuments: boolean): string | null {
  const kind = fileKind(file.name, file.mimeType);
  if (!kind) return 'Send an Excel or CSV file, a photo (JPG, PNG) or a PDF.';
  if (kind !== 'spreadsheet' && !readsDocuments) return 'Reading photos and PDFs isn’t set up yet. You can send an Excel or CSV file.';
  if (file.size && file.size > LIMITS[kind]) {
    return kind === 'photo' ? 'Photos can be up to 5 MB.' : kind === 'pdf' ? 'PDFs can be up to 10 MB.' : 'That file is too large. Split it into smaller files.';
  }
  return null;
}

/** The user's turn for an attached file. */
export function attachedTurn(name: string, note: string): string {
  return note ? `${note}\n(Attached ${name})` : `Attached ${name}`;
}
