/** The reports of the CRM (#1094). The setup says which of them managers and salespeople see. */
export const REPORT_KEYS = ['month', 'funnel', 'money', 'won_lost', 'lost_reasons', 'expected', 'sources', 'conversion', 'salesperson', 'first_answer', 'lead_age', 'followups', 'tickets', 'ticket_kinds', 'forecast', 'revenue_source'] as const;
export type ReportKey = (typeof REPORT_KEYS)[number];
/** The boxes of the dashboard until somebody chooses others. */
export const STARTING_BOXES: ReportKey[] = ['followups', 'month', 'funnel', 'money', 'salesperson'];
