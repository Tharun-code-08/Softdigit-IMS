export const DOCUMENT_WHATSAPP_QUEUE = 'document-whatsapp';

/** Tries for a send that failed at Meta (or a PDF that failed to render), a few minutes apart. */
export const MAX_SEND_ATTEMPTS = 5;
export const SEND_RETRY_BASE_MS = 2 * 60 * 1000;

/** While Meta reviews a new template, the send waits and checks again. */
export const TEMPLATE_WAIT_MS = 15 * 60 * 1000;
/** About a day of waiting for a template review before the send is given up. */
export const MAX_TEMPLATE_WAITS = 96;

export type DocumentWhatsAppStatus = 'QUEUED' | 'SENT' | 'DELIVERED' | 'READ' | 'FAILED' | 'SKIPPED';
export type DocumentWhatsAppTrigger = 'AUTO' | 'MANUAL' | 'RESEND';

export type DocumentWhatsAppJob = { outboxId: string; templateWaits?: number };
