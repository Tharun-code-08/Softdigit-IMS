/**
 * The one bar that stands above all pages: that the phone has no connection, or else what SoftDigit has to say. It pushes the pages down (components/BarAbove).
 * Pure, tested in bar-above.test.ts.
 */
import type { NoticeItem } from '@/lib/service-notices';

export const OFFLINE_WORDS = 'You’re offline. You see what was saved. Receipts and issues are sent later.';
/** For somebody who works only for HR: nothing of HR is saved on the phone or sent later. */
export const OFFLINE_HR_WORDS = 'You’re offline. HR needs a connection.';

export type Above = { kind: 'offline'; text: string } | { kind: 'notice'; notice: NoticeItem; /** How many come after it. */ more: number };

/** One at a time. Offline goes first, as a notice cannot be read anew then. */
export function barAbove({ isOnline, hrAlone, notices }: { isOnline: boolean; hrAlone: boolean; notices: readonly NoticeItem[] }): Above | null {
  if (!isOnline) return { kind: 'offline', text: hrAlone ? OFFLINE_HR_WORDS : OFFLINE_WORDS };
  const [notice, ...rest] = notices;
  return notice && !hrAlone ? { kind: 'notice', notice, more: rest.length } : null;
}
