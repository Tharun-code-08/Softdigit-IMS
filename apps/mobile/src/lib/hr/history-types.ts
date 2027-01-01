/** The change history as the server sends it (the website's hooks/use-hr-history). */

/** What a line is about. `rights`: who works for HR and who sees salaries. */
export const HR_HISTORY_KINDS = ['employee', 'login', 'pay', 'run', 'rights', 'setup', 'leave'] as const;
export type HrHistoryKind = (typeof HR_HISTORY_KINDS)[number];

export type HrHistoryLine = {
  id: string;
  at: string;
  /** Such as LAST_DAY_SET. A newer server can send one that this build has no words for. */
  action: string;
  by: string;
  employee: { id: string; name: string } | null;
  runId: string | null;
  changes: { field: string; from: string | null; to: string | null }[];
  reason: string | null;
};

/** Days are YYYY-MM-DD in the company's time zone, and both are included. */
export type HrHistoryFilters = { employeeId?: string; kind?: HrHistoryKind; from?: string; to?: string };
