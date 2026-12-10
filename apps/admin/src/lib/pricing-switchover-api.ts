import { api, unwrap } from './api';

/** The one-time steps that go with turning the 2027 prices on (POST /platform/pricing-switchover). */
export const SWITCHOVER_STEPS = ['extend_ending_periods', 'extend_running_trials', 'cancel_open_checkouts', 'send_notice'] as const;
export type SwitchoverStep = (typeof SWITCHOVER_STEPS)[number];

/** Days between the notice and the day the new prices apply. */
export const NOTICE_DAYS = 30;

export type SwitchoverRequest = {
  reason: string;
  /** One per dialog: a retry of the same dialog sends the same id. */
  requestId: string;
  steps: SwitchoverStep[];
  /** YYYY-MM-DD, the day the notice goes out. */
  noticeOn: string;
  /** The API default is true (count only); send false to change anything. */
  dryRun?: boolean;
};

export type SwitchoverStepResult = { matched: number; changed: number; skipped?: number; note?: string };

export type SwitchoverResult = {
  dryRun: boolean;
  noticeOn: string;
  effectiveOn: string;
  steps: Partial<Record<SwitchoverStep, SwitchoverStepResult>>;
};

export const pricingSwitchoverApi = {
  run: async (body: SwitchoverRequest) => unwrap<SwitchoverResult>((await api.post('/platform/pricing-switchover', body)).data),
};

const DAY_MS = 86_400_000;

/** YYYY-MM-DD for a date, in the admin's own calendar day. */
export function localDay(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The day the notice goes out unless the admin picks another: tomorrow. */
export function defaultNoticeOn(now = new Date()): string {
  return localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
}

/** The day the new prices apply: the notice day plus 30 days, or null when the text is not a real YYYY-MM-DD date. */
export function effectiveOn(noticeOn: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(noticeOn);
  if (!match) return null;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const t = Date.UTC(y, m - 1, d);
  const check = new Date(t);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;
  return new Date(t + NOTICE_DAYS * DAY_MS).toISOString().slice(0, 10);
}
