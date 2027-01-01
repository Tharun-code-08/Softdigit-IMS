import type { RecordAction } from '@/lib/kit/actions';

export type CreditNoteFacts = { id: string; creditNumber: string; status: string };
export type CreditNoteAction = never;

/** It is only shown, shared and printed. */
export const CREDIT_NOTE_ACTIONS: readonly RecordAction<CreditNoteFacts, CreditNoteAction>[] = [];
