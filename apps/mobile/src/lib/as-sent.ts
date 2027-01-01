/** For a form that changes a record (hooks/use-edit-form), when the record is read again. Pure, tested in as-sent.test.ts. */
import type { SameRules } from '@/lib/kit/form-values';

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
