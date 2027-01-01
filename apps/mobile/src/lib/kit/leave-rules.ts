/** When a page with a form asks before it is left, and what. Pure rules, tested in leave-rules.test.ts; hooks/use-leave-guard asks. */

/** Where a save stands. `unknown`: it was sent, and no answer came back. */
export type SaveStage = 'open' | 'sending' | 'unknown' | 'saved';

export type LeaveState = {
  /** Something differs from the form as it was opened, and is worth keeping. */
  isTyped: boolean;
  stage: SaveStage;
  /** What is typed stays on the phone as a draft. */
  keepsDraft: boolean;
  /** What was sent stays on the phone until its end is known. */
  keepsSent: boolean;
};

/**
 * `none`: the page goes. `draft`: keep it as a draft, discard it, or stay. `discard`: it is lost. `wait`: the page stays, without
 * a question.
 */
export type LeaveQuestion = 'none' | 'draft' | 'discard' | 'wait';

export function leaveQuestion({ isTyped, stage, keepsDraft, keepsSent }: LeaveState): LeaveQuestion {
  if (!isTyped || stage === 'saved') return 'none';
  if (stage !== 'open' && keepsSent) return 'none';
  if (stage === 'sending') return 'wait';
  return keepsDraft ? 'draft' : 'discard';
}

export const DRAFT_QUESTION = {
  title: 'Keep what you typed?',
  message: 'It is not saved yet. As a draft it stays on this phone for 7 days, and it is here when you open this again.',
  keep: 'Keep as a draft',
  discard: 'Discard',
  stay: 'Stay here',
} as const;

export const DISCARD_QUESTION = { title: 'Discard unsaved changes?', message: 'What you typed here is not saved.', confirmLabel: 'Discard changes', cancelLabel: 'Keep editing', tone: 'danger' } as const;
