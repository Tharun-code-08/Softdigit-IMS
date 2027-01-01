import { clockOf } from '@/lib/kit/clock';
import { formatRange } from '@/lib/kit/dates';
import type { SaveStage } from '@/lib/kit/leave-rules';
import type { SavePhase } from '@/lib/save-once';

/** What the phone keeps of a form that makes something new. Pure rules, tested in kept-form.test.ts. */

/** What is kept of a save until its end is known: what was sent, and the form as it was then. */
export type HeldForm<Request, Values> = { request: Request; shown: Values };

/** An older version of the app kept only the request for some forms. It is sent again as it was, and `shown` is null. */
export function heldForm<Request>(body: unknown): { request: Request; shown: unknown } {
  const held = body as Partial<HeldForm<Request, unknown>> | null;
  const isBoth = typeof held === 'object' && held !== null && 'request' in held && 'shown' in held;
  return isBoth ? { request: held.request as Request, shown: held.shown } : { request: body as Request, shown: null };
}

const STAGES: Record<SavePhase, SaveStage> = { loading: 'open', ready: 'open', sending: 'sending', unknown: 'unknown', checking: 'unknown', saved: 'saved' };
export const stageOf = (phase: SavePhase): SaveStage => STAGES[phase];

/** `over`: why it is too late for the form, such as an order of which everything has left. `notHere`: said where the page does not offer it to this person. */
export type WhyNoForm = { over: string | null; isOffered: boolean; notHere: string };
/**
 * What stands in place of a form that makes something of a record, or null while the form stays. It stays as long as the end of a save is not
 * known: the record can be over because of that very save, and only the form can look it up. `isOver`: its draft is of no use any more.
 */
export function insteadOfForm(phase: SavePhase, { over, isOffered, notHere }: WhyNoForm): { text: string; isOver: boolean } | null {
  if (phase !== 'ready') return null;
  if (over !== null) return { text: over, isOver: true };
  return isOffered ? null : { text: notHere, isOver: false };
}

/** "Your unsaved entries were brought back. Last saved 31 Dec, 10:42.", in the words of the website. */
export function broughtBackText(savedAt: number): string {
  const { date, time } = clockOf(new Date(savedAt));
  return `Your unsaved entries were brought back. Last saved ${formatRange(date, date)}, ${time}.`;
}
export const DISCARD_DRAFT = { title: 'Discard draft?', message: 'What you typed here is deleted from this phone, and the form starts anew.', confirmLabel: 'Discard draft', cancelLabel: 'Keep it', tone: 'danger' } as const;
