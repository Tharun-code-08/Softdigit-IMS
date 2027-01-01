import { describe, expect, it } from 'vitest';
import { DRAFT_MAX_AGE_MS } from '@/lib/form-draft';
import { DRAFT_QUESTION, leaveQuestion, type LeaveState } from './leave-rules';

const typed: LeaveState = { isTyped: true, stage: 'open', keepsDraft: true, keepsSent: true };

describe('leaving a form', () => {
  it('asks when something is typed: to keep it, or else whether it may be lost', () => {
    expect(leaveQuestion(typed)).toBe('draft');
    expect(leaveQuestion({ ...typed, keepsDraft: false })).toBe('discard');
  });

  it('does not ask when nothing is, nor after a save', () => {
    expect(leaveQuestion({ ...typed, isTyped: false })).toBe('none');
    expect(leaveQuestion({ ...typed, stage: 'saved' })).toBe('none');
    expect(leaveQuestion({ ...typed, stage: 'saved', keepsDraft: false, keepsSent: false })).toBe('none');
  });

  it('does not ask about what was sent when the phone has it', () => {
    for (const stage of ['sending', 'unknown'] as const) expect(leaveQuestion({ ...typed, stage, keepsDraft: false })).toBe('none');
  });

  it('waits for the answer, and asks after a lost one, where nothing is kept', () => {
    const nowhere: LeaveState = { ...typed, keepsDraft: false, keepsSent: false };
    expect([leaveQuestion({ ...nowhere, stage: 'sending' }), leaveQuestion({ ...nowhere, stage: 'unknown' })]).toEqual(['wait', 'discard']);
  });

  it('says how long a draft is kept', () => {
    expect(DRAFT_QUESTION.message).toContain(`for ${DRAFT_MAX_AGE_MS / 86_400_000} days`);
  });
});
