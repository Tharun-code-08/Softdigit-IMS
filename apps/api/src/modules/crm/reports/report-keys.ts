/** The reports of the CRM (#1094). The setup says which of them managers and salespeople see. */
export const REPORT_KEYS = ['funnel', 'money', 'won_lost', 'lost_reasons', 'expected', 'sources', 'conversion', 'salesperson', 'first_answer', 'lead_age'] as const;
export type ReportKey = (typeof REPORT_KEYS)[number];
