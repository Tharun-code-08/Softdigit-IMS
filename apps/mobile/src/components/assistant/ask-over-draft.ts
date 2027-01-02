import { chooseAction } from '@/components/ConfirmSheet';
import { PAPER_WORDS } from '@/lib/assistant-words';

/** A paper that is read would take the place of the draft that waits, so the person is asked first. Null: they went back. */
export const askOverDraft = ({ taskNumber, chatId }: { taskNumber: number; chatId: string | null }): Promise<'open' | 'read' | 'stay' | null> =>
  chooseAction<'open' | 'read' | 'stay'>({
    title: PAPER_WORDS.draftTitle(taskNumber),
    message: PAPER_WORDS.draftMessage,
    icon: 'document-text-outline',
    choices: [
      ...(chatId === null ? [] : [{ value: 'open' as const, label: PAPER_WORDS.openDraft }]),
      { value: 'read', label: PAPER_WORDS.readAnyway },
      { value: 'stay', label: PAPER_WORDS.stay },
    ],
  });
