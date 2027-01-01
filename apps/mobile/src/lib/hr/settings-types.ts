import type { HrSettingKey } from '@/lib/hr/settings-text';

/** The settings of HR as the server sends them (the website's hooks/use-hr-settings). */

/** After how many days without an answer: a reminder, HR gets the request, and the Owner is told. */
export type UnansweredDays = { remind: number; toHr: number; tellOwner: number };
/** How long one permission can be paid, and how many a month. */
export type PermissionLimits = { longestMinutes: number; perMonth: number };
export type HrSettingValue = string | number | boolean | UnansweredDays | PermissionLimits | null;

/** The value of a setting from a day on. `text` is the value in words, made by the server. */
export type HrSettingLine = {
  /** Null: the start value, which holds until somebody sets another one. */
  id: string | null;
  value: unknown;
  text: string;
  from: string | null;
  by: string | null;
  reason: string | null;
};

export type HrSetting = {
  /** A newer server can send one that this build has no words for. */
  key: HrSettingKey;
  /** Goes up with every change. Sent back, it tells the server which one this page has seen. */
  version: number;
  now: HrSettingLine;
  /** Soonest first. */
  coming: HrSettingLine[];
  /** Newest first. */
  earlier: HrSettingLine[];
  /** NOBODY: something hangs on it, so it cannot change any more. */
  whoMayChange: 'HR' | 'OWNER' | 'NOBODY';
  /** The named person no longer works for HR, so the Owner stands for them. */
  problem: 'CONTACT_NOT_VALID' | null;
};
