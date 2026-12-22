/** One way to show dates, times and rupees across the Control Center: India's format and clock, as the shop app's. */
export const TIME_ZONE = 'Asia/Kolkata';

type Instant = string | number | Date | null | undefined;

function dates(options: Intl.DateTimeFormatOptions, missing = '—') {
  const format = new Intl.DateTimeFormat('en-IN', { timeZone: TIME_ZONE, ...options });
  return (value: Instant) => {
    if (value === null || value === undefined || value === '') return missing;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? missing : format.format(date);
  };
}

/** "5 Dec 2026" */
export const formatDate = dates({ day: 'numeric', month: 'short', year: 'numeric' });
/** "5 Dec" */
export const formatDay = dates({ day: 'numeric', month: 'short' });
/** "5 Dec 2026, 2:05 pm" */
export const formatDateTime = dates({ day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
/** "2:05 pm" */
export const formatTime = dates({ hour: 'numeric', minute: '2-digit' });
/** "Dec 2026" */
export const formatShortMonth = dates({ month: 'short', year: 'numeric' });
/** "December 2026" */
export const formatMonth = dates({ month: 'long', year: 'numeric' });

/** "INR 3,999". The space does not break, so an amount never wraps in a narrow column. */
export const formatRupees = (rupees: number, maximumFractionDigits = 2) => `INR\u00a0${rupees.toLocaleString('en-IN', { maximumFractionDigits })}`;
