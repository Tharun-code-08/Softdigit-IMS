/**
 * Scheduled tenant backups (B1.3 go-live control), kept as company settings.
 * A scheduled backup is an ordinary encrypted backup job with no creator; only those
 * are pruned to the newest `keep`, so backups people take by hand are never deleted.
 */
export const BACKUP_FREQUENCY_KEY = 'backup.frequency';
export const BACKUP_KEEP_KEY = 'backup.keep';
export const BACKUP_FREQUENCIES = ['off', 'daily', 'weekly'] as const;
export type BackupFrequency = (typeof BACKUP_FREQUENCIES)[number];
export const DEFAULT_BACKUP_KEEP = 7;
export const MAX_BACKUP_KEEP = 60;

export type BackupSchedule = { frequency: BackupFrequency; keep: number };

export function backupScheduleFrom(settings: { key: string; value: string }[]): BackupSchedule {
  const get = (key: string) => settings.find((s) => s.key === key)?.value;
  const frequency = BACKUP_FREQUENCIES.find((f) => f === get(BACKUP_FREQUENCY_KEY)) ?? 'off';
  const keep = Number(get(BACKUP_KEEP_KEY));
  return { frequency, keep: Number.isInteger(keep) && keep >= 1 && keep <= MAX_BACKUP_KEEP ? keep : DEFAULT_BACKUP_KEEP };
}

const HOUR = 3600_000;
/** An hour of slack, so an hourly sweep that runs a little early still takes the day's backup. */
const INTERVAL_MS: Record<Exclude<BackupFrequency, 'off'>, number> = { daily: 23 * HOUR, weekly: 7 * 24 * HOUR - HOUR };

/** Whether a scheduled backup is due, given when the last scheduled one was started. */
export function backupDue(frequency: BackupFrequency, lastStartedAt: Date | null, now = new Date()): boolean {
  if (frequency === 'off') return false;
  if (!lastStartedAt) return true;
  return now.getTime() - lastStartedAt.getTime() >= INTERVAL_MS[frequency];
}

/** Of the scheduled backups (newest first), the ones beyond `keep`. */
export function backupsToPrune<T>(newestFirst: T[], keep: number): T[] {
  return newestFirst.slice(Math.max(1, keep));
}
