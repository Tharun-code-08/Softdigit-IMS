import type { ChatChannel } from '@prisma/client';
import type { DocumentPdfKind } from '@/common/pdf/document-pdf.types';

export type OutboundText = {
  /** Destination identity on the channel (WhatsApp: E.164 digits, no "+"). */
  to: string;
  body: string;
};

/** A WhatsApp quick-reply button (title ≤ 20 chars, id ≤ 256 chars). */
export type QuickReply = { id: string; title: string };

/** An interactive button message — body text + 1–3 quick-reply buttons. */
export type OutboundInteractive = {
  to: string;
  body: string;
  /** 1–3 quick-reply buttons. Meta rejects more than 3. */
  buttons: [QuickReply, ...QuickReply[]];
};

/** One row of a WhatsApp list message (title 24 characters, description 72, id 200). */
export type ListRow = { id: string; title: string; description?: string };

/** A list message: one button that opens up to 10 rows (in all sections). */
export type OutboundList = {
  to: string;
  body: string;
  /** The button that opens the list (20 characters). */
  buttonText: string;
  rows: ListRow[];
  /** Heading above the rows inside the list (24 characters). */
  sectionTitle?: string;
};

/** What a list reply carries; the recipient is the conversation's. */
export type ListChoice = {
  buttonText: string;
  rows: ListRow[];
  sectionTitle?: string;
  /** The short question shown with the list when `body` is too long for one (the body is then sent as text first). */
  prompt?: string;
};

/** A file sent as a WhatsApp document message (the PDF of a record). */
export type OutboundDocument = {
  to: string;
  buffer: Buffer;
  filename: string;
  mimeType: string;
  /** Shown under the file (1024 characters). */
  caption?: string;
};

/** A record's PDF, rendered when it is sent (as the person it is sent to), never stored with the message. */
export type DocumentReply = {
  kind: DocumentPdfKind;
  id: string;
  filename?: string;
  /** A copy offered after something succeeded: when the person may not open it, nothing is said (the success already was). */
  optional?: boolean;
};

/** A WhatsApp form (a Flow) sent as a message with one button that opens it. */
export type FlowReply = {
  /** Which form this is (names it in logs and in the session). */
  flowKey: string;
  /** The Flow's id at Meta. */
  flowId: string;
  /** Random and single-use: comes back with the answer, and finds the session. Never kept after the message is sent. */
  token: string;
  /** The button that opens the form (30 characters at most, no emoji). */
  cta: string;
  /** The screen the form opens on. */
  screen: string;
  /** What fills the screen: options and starting values. Must be a non-empty object. */
  data: Record<string, unknown>;
  /** `draft` opens the unpublished version, for testing. Default: published. */
  mode?: 'draft' | 'published';
  /** A form served live by the Flow endpoint: it opens by asking the endpoint for its first screen, so `screen` and `data` are not sent. */
  live?: boolean;
};

/** A form message: the flow plus the words above its button (to a recipient). */
export type OutboundFlow = FlowReply & { to: string; body: string };

/** Caller-facing reply shape: plain text or text + quick-reply buttons. */
export type OutboundReply = (
  | { body: string; buttons?: undefined }
  | {
      body: string;
      buttons: [QuickReply, ...QuickReply[]];
      /** The short question shown with the buttons when `body` is too long for one (the body is then sent as text first). */
      prompt?: string;
    }
) & {
  /** Saved with the message (what the assistant read from a photo, kept for later turns). */
  payload?: Record<string, unknown>;
  /** Sent as a list message instead of plain text. */
  list?: ListChoice;
  /** Sent as the PDF of this record; `body` is its caption. */
  document?: DocumentReply;
  /** Sent as a form with one button that opens it; `body` is the text above the button. */
  flow?: FlowReply;
  /** A document sent after this reply, never instead of it: its own caption, and never a reason to lose the text. */
  attachment?: DocumentReply & { caption?: string };
};

export type SendResult = {
  /** Provider-assigned message id (Meta: `wamid...`), if returned. */
  providerMessageId: string | null;
};

/**
 * A messaging channel the Agent Platform can send through. WhatsApp (Meta
 * Cloud API) is the first implementation; Telegram/Slack/web-chat slot in
 * later behind this same interface — the conversation core never talks to a
 * provider SDK/API directly.
 */
export interface ChannelAdapter {
  readonly channel: ChatChannel;

  /** True when credentials are present and sends can be attempted. */
  isConfigured(): boolean;

  sendText(message: OutboundText): Promise<SendResult>;
}
