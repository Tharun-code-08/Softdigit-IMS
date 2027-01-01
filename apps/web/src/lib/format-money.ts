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

/** Money with two decimals in the workspace's locale: ₹1,23,456.50, or 1,23,456.50 without the symbol. */
export function formatAmountRegional(value: number, { currency = true }: { currency?: boolean } = {}, format: RegionalFormat = getRegionalFormat()): string {
  return new Intl.NumberFormat(format.locale, {
    ...(currency ? { style: 'currency' as const, currency: format.currency } : {}),
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

/** A rate or price per unit: two decimals, up to four when it has them (the Guest house template keeps four). */
export function formatRate(value: number, { currency = true }: { currency?: boolean } = {}, format: RegionalFormat = getRegionalFormat()): string {
  return new Intl.NumberFormat(format.locale, {
    ...(currency ? { style: 'currency' as const, currency: format.currency } : {}),
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  }).format(value);
}

/** A rate as it stands in an entry box or a file: "7.00", "7.0714". */
export function rateText(value: number): string {
  const four = value.toFixed(4);
  return four.endsWith('00') ? four.slice(0, -2) : four.replace(/0$/, '');
}

/**
 * Short money for chart axes and tight tiles. Indian locales use lakh and crore
 * (₹1.2 L, ₹3.4 Cr); others use the locale's compact notation (₹1.2M).
 */
export function formatCompactMoney(value: number, format: RegionalFormat = getRegionalFormat()): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (format.locale.endsWith('-IN')) {
    const symbol =
      new Intl.NumberFormat(format.locale, { style: 'currency', currency: format.currency })
        .formatToParts(0)
        .find((p) => p.type === 'currency')?.value ?? '';
    const short = (n: number) => String(Number(n.toFixed(n >= 100 ? 0 : 1)));
    if (abs >= 1e7) return `${sign}${symbol}${short(abs / 1e7)} Cr`;
    if (abs >= 1e5) return `${sign}${symbol}${short(abs / 1e5)} L`;
    if (abs >= 1e3) return `${sign}${symbol}${short(abs / 1e3)}K`;
    return `${sign}${symbol}${Math.round(abs)}`;
  }
  return new Intl.NumberFormat(format.locale, {
    style: 'currency',
    currency: format.currency,
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(value);
}
