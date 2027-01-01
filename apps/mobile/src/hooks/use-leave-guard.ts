import { useState } from 'react';
import { usePreventRemove } from 'expo-router';
import { chooseAction, confirmAction } from '@/components/ConfirmSheet';
import { DISCARD_QUESTION, DRAFT_QUESTION, type LeaveQuestion } from '@/lib/kit/leave-rules';
import { useAuthStore } from '@/store/authStore';
import { isLocked } from '@/store/lockStore';

/**
 * Holds a page while there is something to ask before it is left (lib/kit/leave-rules). `ask` answers whether the page may go.
 * A sign-out and a switch of company take the page away without a question.
 *
 * Answers a function that lets the page go: call it right before going on after a save, as what was typed still counts until
 * the page is drawn again.
 */
export function useLeaveGuard(question: LeaveQuestion, ask: () => Promise<boolean>): () => void {
  const isSignedIn = useAuthStore((s) => s.accessToken !== null);
  const companyId = useAuthStore((s) => s.user?.companyId);
  const [openedIn] = useState(companyId);
  /** The person has said that it may go. */
  const [goes, setGoes] = useState(false);
  return usePreventRemove(isSignedIn && companyId === openedIn && !goes && question !== 'none', ({ repeat }) => {
    if (question === 'wait') return;
    void ask().then((isSure) => {
      if (!isSure) return;
      setGoes(true);
      repeat();
    });
  });
}

/** Asks what becomes of what is typed, and answers whether the form may go. `discard`: takes the draft away. */
export async function askToLeave(question: LeaveQuestion, discard: () => unknown): Promise<boolean> {
  if (question === 'none') return true;
  if (question === 'wait') return false;
  if (question === 'discard') return confirmAction(DISCARD_QUESTION);
  // Nothing is asked under the app lock, and a draft is not lost.
  if (isLocked()) return true;
  const { title, message, keep, discard: throwAway, stay } = DRAFT_QUESTION;
  const chosen = await chooseAction({
    title, message, icon: 'document-text-outline', choices: [{ value: 'keep', label: keep }, { value: 'discard', label: throwAway, isDanger: true }, { value: 'stay', label: stay }],
  });
  if (chosen === 'discard') await discard();
  return chosen === 'keep' || chosen === 'discard';
}
