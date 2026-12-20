/**
 * Quota window boundaries in a tenant's timezone (PR-2 #14). Cost Explorer —
 * and every other billing dashboard — uses a fixed calendar boundary: without
 * a tenant-aware zone, an IST tenant on a UTC server gets a 5.5h-shifted day,
 * which both surprises them and double-bills around midnight.
 *
 * Pure data-free helpers: inject `now` for testability.
 */

/** Minutes the zone is at (or was, at `date`) from UTC. Throws for bad zones. */
export function timeZoneOffsetMinutes(date: Date, timeZone: string): number {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const parts = Object.fromEntries(dtf.formatToParts(date).map((p) => [p.type, p.value]));
  const asUTC = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour) % 24,
    Number(parts.minute),
    Number(parts.second),
  );
  return (asUTC - date.getTime()) / 60_000;
}

/** The instant local midnight started the current day in `timeZone`. */
export function zonedDayStart(now: Date, timeZone: string): Date {
  const offset = timeZoneOffsetMinutes(now, timeZone);
  const localMs = now.getTime() + offset * 60_000;
  const localMidnight = Math.floor(localMs / 86_400_000) * 86_400_000;
  return new Date(localMidnight - offset * 60_000);
}

/** The instant the current calendar month began in `timeZone`. */
export function zonedMonthStart(now: Date, timeZone: string): Date {
  const offset = timeZoneOffsetMinutes(now, timeZone);
  const localMs = now.getTime() + offset * 60_000;
  const local = new Date(localMs); // interpret as UTC for calendar math
  const localMonthStart = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1);
  return new Date(localMonthStart - offset * 60_000);
}

/** True when `timeZone` is a zone id Intl can format (IANA name or offset). */
export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}
