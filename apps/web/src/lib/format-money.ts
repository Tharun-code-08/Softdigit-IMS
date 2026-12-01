import { getRegionalFormat } from './regional-format';
export type RegionalFormat = { locale: string; currency: string; timeZone?: string; dateStyle?: Intl.DateTimeFormatOptions['dateStyle'] };

export function formatMoney(value: number, format: RegionalFormat = getRegionalFormat()): string {
  return new Intl.NumberFormat(format.locale, {
    style: 'currency',
    currency: format.currency,
    maximumFractionDigits: value % 1 === 0 ? 0 : 2,
  }).format(value);
}

/** @deprecated Prefer formatMoney with the tenant's effective regional format. */
export function formatInr(value: number): string { return formatMoney(value); }

export function formatRegionalDate(value: Date | string, format: Pick<RegionalFormat, 'locale' | 'timeZone' | 'dateStyle'> = getRegionalFormat()): string {
  return new Intl.DateTimeFormat(format.locale, { timeZone: format.timeZone, dateStyle: format.dateStyle ?? 'medium' }).format(new Date(value));
}

/** A moment (date and time) in the workspace's locale and time zone, like formatRegionalDate for dates. */
export function formatRegionalDateTime(value: Date | string, format: Pick<RegionalFormat, 'locale' | 'timeZone' | 'dateStyle'> = getRegionalFormat()): string {
  return new Intl.DateTimeFormat(format.locale, { timeZone: format.timeZone, dateStyle: format.dateStyle ?? 'medium', timeStyle: 'short' }).format(new Date(value));
}
