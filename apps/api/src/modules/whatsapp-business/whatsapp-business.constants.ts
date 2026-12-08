/**
 * Customer documents a workspace may send on its own WhatsApp number. The keys match the
 * document email outbox's entity types, so sending can follow the same automatic triggers.
 */
export const WHATSAPP_DOCUMENT_KINDS = {
  invoice: 'Sales invoices',
  payment: 'Payment receipts',
  'sales-order': 'Sales orders',
  'sales-quotation': 'Quotations',
  /** The till's own bill, sent after a POS sale to the buyer's number. */
  'pos-bill': 'POS bills',
} as const;

export type WhatsAppDocumentKind = keyof typeof WHATSAPP_DOCUMENT_KINDS;

export const WHATSAPP_DOCUMENT_KIND_KEYS = Object.keys(WHATSAPP_DOCUMENT_KINDS) as WhatsAppDocumentKind[];

export function isWhatsAppDocumentKind(value: string): value is WhatsAppDocumentKind {
  return Object.prototype.hasOwnProperty.call(WHATSAPP_DOCUMENT_KINDS, value);
}

/** CLOUD: the number moved to the Cloud API. COEXISTENCE: it stays in the WhatsApp Business app too. */
export const WHATSAPP_ONBOARDING_MODES = ['CLOUD', 'COEXISTENCE'] as const;
export type WhatsAppOnboardingMode = (typeof WHATSAPP_ONBOARDING_MODES)[number];

/** Graph API version used for a workspace's own number. */
export const DEFAULT_META_GRAPH_URL = 'https://graph.facebook.com/v23.0';
