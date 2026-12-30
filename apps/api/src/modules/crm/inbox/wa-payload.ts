/** What one message of Meta's webhook says, in the words the inbox keeps (#1092). */
export type WaMessage = {
  id?: string;
  from?: string;
  timestamp?: string;
  type?: string;
  text?: { body?: string };
  button?: { text?: string; payload?: string };
  interactive?: { type?: string; button_reply?: { id?: string; title?: string }; list_reply?: { id?: string; title?: string }; nfm_reply?: { body?: string } };
  image?: { id?: string; mime_type?: string; caption?: string };
  document?: { id?: string; mime_type?: string; filename?: string; caption?: string };
  audio?: { id?: string; mime_type?: string };
  video?: { id?: string; mime_type?: string; caption?: string };
  sticker?: { id?: string; mime_type?: string };
  location?: { latitude?: number; longitude?: number; name?: string; address?: string };
  contacts?: Array<{ name?: { formatted_name?: string }; phones?: Array<{ phone?: string }> }>;
};

export type ReadMessage = {
  kind: string;
  body: string;
  media: { id: string; mimeType: string; fileName: string | null } | null;
  /** A row picked from our "Which branch?" list: the shop's id. */
  branch: string | null;
  /** Says something about the enquiry: a reaction or an unknown kind does not. */
  content: boolean;
};

export const BRANCH_ROW = 'crm:branch:';
const MOST = 4096;
const cut = (value: string | undefined) => (value ?? '').slice(0, MOST);

export function readMessage(message: WaMessage): ReadMessage {
  const kind = message.type ?? 'other';
  const plain = (body: string, content = true): ReadMessage => ({ kind, body: cut(body), media: null, branch: null, content: content && body.trim().length > 0 });
  switch (kind) {
    case 'text':
      return plain(message.text?.body ?? '');
    case 'button':
      return plain(message.button?.text ?? message.button?.payload ?? '');
    case 'interactive': {
      const picked = message.interactive?.list_reply ?? message.interactive?.button_reply;
      const branch = picked?.id?.startsWith(BRANCH_ROW) ? picked.id.slice(BRANCH_ROW.length) : null;
      return { ...plain(picked?.title ?? message.interactive?.nfm_reply?.body ?? '', !branch), branch };
    }
    case 'image':
    case 'document':
    case 'audio':
    case 'video':
    case 'sticker': {
      const file = message[kind];
      const caption = kind === 'image' || kind === 'video' || kind === 'document' ? message[kind]?.caption : undefined;
      const fileName = kind === 'document' ? (message.document?.filename ?? null) : null;
      return { kind, body: cut(caption), media: file?.id ? { id: file.id, mimeType: file.mime_type ?? 'application/octet-stream', fileName } : null, branch: null, content: kind !== 'sticker' };
    }
    case 'location': {
      const at = message.location;
      return plain([at?.name, at?.address, at?.latitude !== undefined ? `${at.latitude}, ${at.longitude}` : null].filter(Boolean).join(', '));
    }
    case 'contacts':
      return plain((message.contacts ?? []).map((one) => [one.name?.formatted_name, one.phones?.[0]?.phone].filter(Boolean).join(' ')).join(', '));
    default:
      return plain('', false);
  }
}

/** WhatsApp allows a free answer for 24 hours after the person's last message. A little less, for the way there. */
export const WINDOW_MS = 24 * 3600_000 - 5 * 60_000;
export const windowEnds = (lastInboundAt: Date | null): Date | null => (lastInboundAt ? new Date(lastInboundAt.getTime() + WINDOW_MS) : null);
export const windowOpen = (lastInboundAt: Date | null, now = new Date()): boolean => (windowEnds(lastInboundAt)?.getTime() ?? 0) > now.getTime();

/** How far a message of ours got. A report never moves it back. */
export const STATUSES_BEFORE = {
  SENT: ['SENDING', 'UNKNOWN'],
  DELIVERED: ['SENDING', 'UNKNOWN', 'SENT'],
  READ: ['SENDING', 'UNKNOWN', 'SENT', 'DELIVERED'],
  FAILED: ['SENDING', 'UNKNOWN', 'SENT'],
} as const;
export type ReportedStatus = keyof typeof STATUSES_BEFORE;
export const reportedStatus = (status: string | undefined): ReportedStatus | null => {
  const word = status?.toUpperCase();
  return word && word in STATUSES_BEFORE ? (word as ReportedStatus) : null;
};
