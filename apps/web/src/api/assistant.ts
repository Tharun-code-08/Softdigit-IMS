import { api } from '@/api/client';
import { pageField } from '@/api/page-field';
import { apiData } from '@/lib/api-data';

/** A chat turn. Replies keep the signature the API gave them: unsigned replies are not trusted as history. */
export type AssistantTurn = { role: 'user' | 'assistant'; text: string; sig?: string };
/** One line of a list read from a photo, as the review table shows it. */
export type DraftListLine = {
  /** The product was picked from close names: worth a check. */
  guessed?: boolean;
  /** Stock on hand (opening stock) or selling price (price change) now. */
  was?: number | null;
  /** The line's number on the paper; edits name lines by it. */
  index: number;
  name: string;
  /** The line as written, in its own script. */
  written: string;
  productId: string | null;
  label: string | null;
  suggestions: Array<{ id: string; label: string }>;
  isNew: boolean;
  unit: string | null;
  quantity: number | null;
  /** As it was written, when the line is shown in the product's own unit ("500 g" is 0.5 KG). */
  said?: { quantity: number; unit: string | null };
  /** The line in the stock unit, when it is in another unit of the product (2 BOX is 24 PCS). */
  stock?: { quantity: number; unit: string };
  rate: number | null;
  rateFromCatalog: boolean;
  sellingPrice: number | null;
  removed: boolean;
  removedWhy: 'crossed_out' | 'by_person' | null;
  doubts: Array<{ fields: string[]; text: string }>;
};
/** A draft made from a photo: its lines and what still blocks approval. */
export type DraftList = {
  version: number;
  action: 'purchase_order' | 'goods_receipt' | 'add_products' | 'sales_order' | 'quotation' | 'stocktake' | 'opening_stock' | 'price_change' | 'customer_return' | 'delivery_note' | 'supplier_return' | 'supplier_bill' | 'goods_issue' | 'gi_return';
  /** What has to be picked for the whole draft: an approver, the record it is against, a reason. */
  asks?: Array<{ field: 'approver' | 'document' | 'location' | 'reason'; label: string; question: string; none: string; options: Array<{ id: string; label: string }>; chosen: { id: string; label: string } | null }>;
  /** Sales orders and quotations. */
  customer?: string | null;
  customerOnFile?: boolean;
  readingNumber: number;
  supplier: string | null;
  supplierOnFile: boolean;
  /** Not on file, and approving adds them. */
  supplierIsNew?: boolean;
  /** A product list: whether its quantities are recorded as opening stock. */
  openingStock?: boolean;
  warehouse: string;
  date: string;
  remarks: string | null;
  total: number | null;
  lines: DraftListLine[];
  blockers: Array<{ line: number | null; text: string }>;
};
/** A change to a draft's list; the server checks every one and applies them together or not at all. */
export type DraftListEdit =
  | { op: 'set'; line: number; field: 'quantity' | 'rate' | 'sellingPrice' | 'unit' | 'name'; value: number | string }
  | { op: 'remove'; line: number }
  | { op: 'restore'; line: number }
  | { op: 'use_product'; line: number; productId: string; label: string }
  | { op: 'make_new'; line: number; value: boolean }
  | { op: 'confirm'; line?: number }
  | { op: 'add_new_products' }
  | { op: 'record_opening_stock'; value: boolean }
  | { op: 'selling_price_same_as_purchase' }
  | { op: 'header'; field: 'date' | 'remarks' | 'supplier' | 'customer' | 'approver' | 'document' | 'location' | 'reason'; value: string };

/** A draft the assistant made: nothing happens until the user approves it (AI-1). */
export type AssistantDraft = {
  id: string;
  taskNumber: number;
  type: string;
  summary: string;
  /** Moves money: in the phone app, approving asks the user to confirm it's them (AI-4). */
  stepUp?: boolean;
  status: 'WAITING_APPROVAL' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
  createdAt: string;
  /** Present for a draft made from a photo: the lines to review and change before approving. */
  list?: DraftList;
};
export type AssistantDecision = { status: AssistantDraft['status']; reply: string; message?: ChatMessage | null };

/** A saved chat in the history. */
/** `whatsapp`: a chat held on WhatsApp, shown here to read and to continue in a new chat. */
export type ChatSource = 'app' | 'whatsapp';
export type ChatSummary = { id: string; title: string; updatedAt: string; source?: ChatSource };
export type ChatPage = { chats: ChatSummary[]; nextCursor: string | null };
/** How a turn ended: only complete turns are history the model sees again. */
export type ChatOutcome = 'pending' | 'complete' | 'blocked' | 'failed' | 'stopped';
export type ChatMessage = {
  id: string;
  role: 'user' | 'assistant';
  kind: 'text' | 'attachment' | 'decision';
  text: string;
  outcome: ChatOutcome;
  turnId: string | null;
  createdAt: string;
  /** Your thumbs up or down, on assistant replies. */
  feedback?: ReplyFeedback | null;
  /** Photos this reply read (kept 30 days): the reading number and how many photos. */
  photos?: Array<{ reading: number; count: number }>;
  /** A photo or file you sent on WhatsApp. */
  attachment?: 'image' | 'document';
  /** Answered without using the AI, so nothing came out of your allowance. */
  instant?: boolean;
  /** WhatsApp chats: a reply that did not reach your phone. */
  delivery?: 'failed';
  /** WhatsApp chats: a message the assistant sent by itself (daily_summary, low_stock, overdue...). */
  scheduled?: string;
  /** WhatsApp chats: you typed this here on the website. */
  fromWeb?: boolean;
};
/** Which chats the history shows. */
export type ChatFilter = 'all' | 'app' | 'whatsapp';
export type FeedbackReason = 'wrong_numbers' | 'didnt_answer' | 'too_long' | 'other';
export type ReplyFeedback = { value: 'up' | 'down'; reason: FeedbackReason | null };
export type ChatDetail = {
  chat: { id: string; title: string; source?: ChatSource; readOnly?: boolean };
  messages: ChatMessage[];
  draft: AssistantDraft | null;
  /** WhatsApp chats: until when a message sent from here is answered on your phone (null: WhatsApp's 24 hours are over). */
  whatsapp?: { replyUntil: string | null };
};
/** The person's own monthly AI allowance: a share and the day it starts again (the 1st, India time). Never money. */
export type AssistantUsage = { percentUsed: number; state: 'ok' | 'near' | 'reached'; resetsAt: string };

/** One question of a saved chat, answered (or refused), as the server saved it. */
export type ChatTurnReply = {
  status: AssistantReply['status'];
  chat: { id: string; title: string };
  turnId: string;
  userMessage: ChatMessage | null;
  message: ChatMessage | null;
  draft: AssistantDraft | null;
  usage?: AssistantUsage;
};
/** Where a file attached in a saved chat was saved. */
export type ChatFileFields = Partial<Pick<ChatTurnReply, 'chat' | 'turnId' | 'userMessage'>> & { message?: ChatMessage | null };
export type AssistantReply = {
  status: 'ok' | 'blocked' | 'not_configured' | 'quota_reached' | 'failure';
  reply: string;
  sig?: string;
  /** The draft now waiting for a decision, if any. */
  draft?: AssistantDraft | null;
};

/** An attached spreadsheet (AI-2): a draft card, still being checked, or why there is nothing to approve. */
export type AssistantFileReply = {
  status: 'draft' | 'checking' | 'problem';
  reply: string;
  importId?: string;
  draft?: AssistantDraft | null;
  /** A page with the full picture: the import, or Data import. */
  link?: string;
};

/** What the AI made of an attached photo or PDF (AI-3): its answer, and the draft it prepared, if any. */
export type AssistantDocumentReply = AssistantReply & { kind: 'document' };

/** Most earlier turns sent with a question (the API's IN_APP_HISTORY_LIMIT). */
export const ASSISTANT_HISTORY_LIMIT = 12;

export type PhotoStage = { step: 'reading' | 'matching' | 'checking' | 'answering'; lines?: number };

export const assistantApi = {
  status: async (): Promise<{ available: boolean; readsDocuments?: boolean; switchedOff?: boolean }> =>
    apiData<{ available: boolean; readsDocuments?: boolean; switchedOff?: boolean }>(await api.get('/assistant/status')),
  /** A signal lets the user stop waiting (Stop); the server may still finish the answer. */
  ask: async (message: string, history: AssistantTurn[], signal?: AbortSignal): Promise<AssistantReply> =>
    apiData<AssistantReply>(
      await api.post(
        '/assistant/chat',
        {
          message,
          // Only the fields the API takes.
          history: history.slice(-ASSISTANT_HISTORY_LIMIT).map(({ role, text, sig }) => ({ role, text, ...(sig ? { sig } : {}) })),
        },
        signal ? { signal } : undefined,
      ),
    ),
  /** Saved chats, newest first; `q` searches titles. */
  usage: async (): Promise<AssistantUsage> => apiData<AssistantUsage>(await api.get('/assistant/usage')),
  chats: async (params: { cursor?: string; q?: string; source?: ChatFilter } = {}): Promise<ChatPage> =>
    apiData<ChatPage>(
      await api.get('/assistant/chats', {
        params: { ...(params.cursor ? { cursor: params.cursor } : {}), ...(params.q ? { q: params.q } : {}), ...(params.source && params.source !== 'all' ? { source: params.source } : {}) },
      }),
    ),
  chat: async (id: string): Promise<ChatDetail> => apiData<ChatDetail>(await api.get(`/assistant/chats/${id}`)),
  /**
   * A question in a saved chat (a new one without chatId). `clientKey` names the question: sending it again (Try
   * again) returns the saved answer instead of asking twice. The signal stops waiting; the server still saves the answer.
   */
  askInChat: async (input: { chatId: string | null; clientKey: string; message: string }, signal?: AbortSignal): Promise<ChatTurnReply> =>
    apiData<ChatTurnReply>(
      await api.post(
        '/assistant/chats/messages',
        { message: input.message, clientKey: input.clientKey, ...(input.chatId ? { chatId: input.chatId } : {}), ...pageField() },
        signal ? { signal } : undefined,
      ),
    ),
  /** Rates a reply; null removes the rating. A reason goes with a thumbs down only. */
  feedback: async (messageId: string, value: ReplyFeedback['value'] | null, reason?: FeedbackReason | null): Promise<ReplyFeedback | null> =>
    apiData<{ feedback: ReplyFeedback | null }>(
      await api.put(`/assistant/messages/${messageId}/feedback`, { value, ...(reason ? { reason } : {}) }),
    ).feedback,
  /** Sends a message into your own WhatsApp chat: the assistant answers it on your phone (and here). */
  sendToWhatsApp: async (id: string, text: string): Promise<{ sent: true; replyUntil: string }> =>
    apiData<{ sent: true; replyUntil: string }>(await api.post(`/assistant/chats/${id}/whatsapp`, { text })),
  /** Starts a new chat from the latest messages of a WhatsApp chat (the WhatsApp chat is not changed). */
  continueChat: async (id: string): Promise<{ id: string; title: string }> => apiData<{ id: string; title: string }>(await api.post(`/assistant/chats/${id}/continue`)),
  /** One photo the assistant read for you (kept 30 days). */
  photo: async (reading: number, index: number): Promise<Blob> =>
    (await api.get<Blob>(`/assistant/chats/readings/${reading}/photos/${index}`, { responseType: 'blob' })).data,
  renameChat: async (id: string, title: string): Promise<ChatSummary> => apiData<ChatSummary>(await api.patch(`/assistant/chats/${id}`, { title })),
  deleteChat: async (id: string): Promise<void> => {
    await api.delete(`/assistant/chats/${id}`);
  },
  draft: async (): Promise<AssistantDraft | null> => apiData<{ draft: AssistantDraft | null }>(await api.get('/assistant/draft')).draft,
  /** Changes the lines of a draft made from a photo (no AI call). `version` is the list you were looking at. */
  editList: async (id: string, version: number, edits: DraftListEdit[]): Promise<AssistantDraft> =>
    apiData<{ draft: AssistantDraft }>(await api.patch(`/assistant/drafts/${id}/list`, { version, edits })).draft,
  /** Carries on a draft that stopped partway: what was done stays done. */
  retry: async (id: string): Promise<AssistantDecision> => apiData<AssistantDecision>(await api.post(`/assistant/drafts/${id}/retry`)),
  approve: async (id: string): Promise<AssistantDecision> => apiData<AssistantDecision>(await api.post(`/assistant/drafts/${id}/approve`)),
  cancel: async (id: string): Promise<AssistantDecision> => apiData<AssistantDecision>(await api.post(`/assistant/drafts/${id}/cancel`)),
  /**
   * A spreadsheet comes back as an import (AI-2); a photo or PDF as the AI's answer (AI-3, `kind: 'document'`). With
   * `chat`, the file and its answer are saved in that chat (a new one when chatId is null); the key names the turn.
   */
  attachFile: async (
    file: File,
    message: string,
    idempotencyKey: string,
    chat?: { chatId: string | null },
  ): Promise<(AssistantFileReply | AssistantDocumentReply) & ChatFileFields> => {
    const form = new FormData();
    if (message) form.append('message', message);
    if (chat) {
      form.append('clientKey', idempotencyKey);
      if (chat.chatId) form.append('chatId', chat.chatId);
    }
    form.append('file', file);
    return apiData<(AssistantFileReply | AssistantDocumentReply) & ChatFileFields>(
      await api.post('/assistant/files', form, { headers: { 'Idempotency-Key': idempotencyKey } }),
    );
  },
  /**
   * Photos or a PDF of one paper (several photos are its pages), read together by the AI in a saved chat.
   * The key names the turn: sending it again returns the saved answer instead of reading twice.
   */
  /** How far the photos sent under this key have got. */
  photoProgress: async (idempotencyKey: string): Promise<PhotoStage | null> => apiData<{ stage: PhotoStage | null }>(await api.get(`/assistant/photos/progress/${idempotencyKey}`)).stage,
  attachPhotos: async (files: File[], message: string, idempotencyKey: string, chat: { chatId: string | null }): Promise<AssistantDocumentReply & ChatFileFields> => {
    const form = new FormData();
    if (message) form.append('message', message);
    form.append('clientKey', idempotencyKey);
    if (chat.chatId) form.append('chatId', chat.chatId);
    for (const file of files) form.append('files', file);
    return apiData<AssistantDocumentReply & ChatFileFields>(await api.post('/assistant/photos', form, { headers: { 'Idempotency-Key': idempotencyKey }, timeout: 180_000 }));
  },
  fileProgress: async (importId: string, chatId?: string): Promise<AssistantFileReply> =>
    apiData<AssistantFileReply>(await api.get(`/assistant/files/${importId}`, chatId ? { params: { chatId } } : undefined)),
};
