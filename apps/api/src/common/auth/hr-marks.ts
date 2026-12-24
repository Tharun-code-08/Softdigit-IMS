/**
 * The marks on a membership beside its role: whether the person works for HR, and the Owner's yes or no to seeing
 * salaries. They belong to one stay in the company, so leaving it and joining it again both clear them.
 */
export const NO_HR_MARKS = { isHr: false, seesPay: null } as const;
