export const CALL_OUTCOMES = ['INTERESTED', 'WANTS_PRICE', 'CALL_BACK', 'NO_ANSWER', 'NOT_INTERESTED', 'WRONG_NUMBER'] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];

/** Whether the person was spoken to. A wrong number was answered, but by somebody else. */
export const spokenTo = (outcome: CallOutcome): boolean => outcome !== 'NO_ANSWER' && outcome !== 'WRONG_NUMBER';
