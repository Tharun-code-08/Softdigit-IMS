/**
 * Two things for a form that changes a record (hooks/use-edit-form), on its way to the server and back. Pure but for what is
 * handed in, tested in as-sent.test.ts.
 */
import { isChangedMeanwhile, type Opened } from '@/lib/kit/edit-rules';
import { hasChanges, onNewerRecord, type SameRules } from '@/lib/kit/form-values';

/**
 * The record as it was read again, in the writing of the person where both say the same: "2.50" was sent, and 2.5 is there. So a
 * save of which the answer got lost is known again. This is no rule for `same` of the form: that one is asked at each letter too,
 * and "2." would be taken for the 2 of the record before the next digit comes.
 */
export function asSent<T extends object>(now: T, sent: T | null, alike: SameRules<T>): T {
  if (!sent) return now;
  const rules = Object.entries(alike) as unknown as [keyof T, (one: unknown, other: unknown) => boolean][];
  const known = rules.filter(([name, rule]) => now[name] != null && sent[name] != null && rule(sent[name], now[name]));
  return { ...now, ...Object.fromEntries(known.map(([name]) => [name, sent[name]])) };
}

/** For a text that is saved without the spaces around it. */
export const isSameText = (one: string, other: string): boolean => one.trim() === other.trim();

/**
 * Sends a change to a server that compares versions. A record can have a newer version with nothing in it changed, such as after
 * its first PDF: then the same is sent once more over that one. When somebody has really changed it, the refusal stands.
 */
export async function sendOver<T extends object>(opened: Opened<T>, send: (version: string) => Promise<unknown>, read: () => Promise<Opened<T>>, same?: SameRules<T>): Promise<void> {
  try {
    await send(opened.version);
  } catch (error) {
    if (!isChangedMeanwhile(error)) throw error;
    const now = await read().catch(() => null);
    if (!now || now.version === opened.version || hasChanges(onNewerRecord(now.values, opened.values, same))) throw error;
    await send(now.version);
  }
}
