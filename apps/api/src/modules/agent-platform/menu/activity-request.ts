import { TYPED_MAX } from './typed-limit';

/** "whatsapp activity", "whatsapp activity 30 days": an administrator asks how the WhatsApp forms and drafts are doing. */
export type ActivityRequest = { days?: number };

const ACTIVITY = /^(?:(?:please|pls)\s+)?(?:show\s+|give\s+me\s+|check\s+)?(?:the\s+|my\s+)?whatsapp\s+(?:activity|usage|report|stats|failures)(?:\s+(?:for\s+)?(?:the\s+)?(?:last\s+|past\s+)?(?:(\d{1,2})\s+days?|(week)|(month)))?\s*[?.!]*$/i;

/**
 * Understood in code, with no assistant call, and only when the whole message is this request: a sentence about WhatsApp in general
 * ("how do I use whatsapp?") is left to the assistant. The answer is for administrators; who may see it is decided where it is answered.
 */
export function parseActivityRequest(text: string): ActivityRequest | null {
  if (text.length > TYPED_MAX) return null;
  const m = ACTIVITY.exec(text.trim().replace(/\s+/g, ' '));
  if (!m) return null;
  if (m[1]) return { days: Number(m[1]) };
  if (m[2]) return { days: 7 };
  if (m[3]) return { days: 30 };
  return {};
}
