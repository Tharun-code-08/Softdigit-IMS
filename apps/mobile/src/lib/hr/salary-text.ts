/** Whether somebody is in PF and in ESI, and what both sides pay on, from the website's features/hr/salary/salary-text. */
export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export const PF_WORDS = { PF_AND_PENSION: 'in PF and in the pension scheme', PF_ONLY: 'in PF, without pension', OUT: 'not in PF' };
export const ESI_WORDS = { IN: 'in ESI', UNTIL_PERIOD_END: 'in ESI until the end of the half-year', OUT: 'not in ESI' };
export const PF_BASES = { CEILING: 'At most the PF limit', FULL_PAY: 'Full pay' };
