import type { ReportKey } from '../types';

/** As the server titles them, in the order they are listed. */
export const REPORT_NAMES: { key: ReportKey; name: string }[] = [
  { key: 'month', name: 'Against the month before' },
  { key: 'funnel', name: 'Sales funnel' },
  { key: 'money', name: 'Money by stage' },
  { key: 'won_lost', name: 'Won and lost' },
  { key: 'lost_reasons', name: 'Why sales were lost' },
  { key: 'expected', name: 'Money expected' },
  { key: 'sources', name: 'Where leads come from' },
  { key: 'conversion', name: 'Leads that became customers' },
  { key: 'salesperson', name: 'By salesperson' },
  { key: 'first_answer', name: 'First answer' },
  { key: 'lead_age', name: 'How old the open leads are' },
  { key: 'followups', name: 'Follow-ups' },
  { key: 'tickets', name: 'Service tickets now' },
  { key: 'ticket_kinds', name: 'Service by kind' },
  { key: 'forecast', name: 'Forecast against target' },
  { key: 'revenue_source', name: 'Revenue by source' },
];
export const reportName = (key: ReportKey) => REPORT_NAMES.find((one) => one.key === key)?.name ?? key;
