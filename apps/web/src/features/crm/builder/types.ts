export type Dataset = 'leads' | 'deals' | 'leads_deals' | 'calls' | 'tasks' | 'campaigns' | 'complaints';
/** `adds: false` is a figure that would be counted twice if it were added up. */
export type BuilderField = { key: string; label: string; kind: 'text' | 'number' | 'date' | 'choice'; groups: boolean; adds?: false };
export type Op = 'is' | 'is_not' | 'contains' | 'at_least' | 'at_most' | 'empty' | 'filled';
export type Range = 'all' | 'today' | 'this_week' | 'this_month' | 'last_month' | 'last_90_days' | 'this_year';
export type ChartKind = 'none' | 'bar' | 'line' | 'pie';
export type Definition = {
  dataset: Dataset;
  columns: string[];
  filters: { field: string; op: Op; value: string }[];
  period: { field: string; range: Range };
  group: string | null;
  across: string | null;
  measure: { how: 'count' | 'sum' | 'average'; of: string | null };
  chart: ChartKind;
};
export type Format = 'csv' | 'xlsx' | 'pdf';
export type Schedule = { every: 'day' | 'week' | 'month'; hour: number; weekday: number; monthDay: number; format: Format; recipients: string[] };
export type SavedReport = {
  id: string;
  name: string;
  /** Only for who may change the report. */
  definition?: Definition;
  onDashboard: boolean;
  mayChange: boolean;
  sharedRoles?: string[];
  schedule?: Schedule | null;
  lastSentAt?: string | null;
  lastSendNote?: string | null;
};
export type Worked = {
  name: string;
  asOf: string;
  chart: ChartKind;
  days: { from: string; to: string } | null;
  columns: { key: string; label: string; kind: BuilderField['kind'] }[];
  rows: (string | number | null)[][];
  total: (string | number | null)[] | null;
  lines: number;
};
export type SaveInput = { id?: string; name: string; definition: Definition; sharedRoles: string[]; onDashboard: boolean; schedule?: Schedule | null };
