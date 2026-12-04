/**
 * What every SoftdigitIMS email looks like: one name, one palette, one logo.
 * The product name is used everywhere a person reads it; the company name only in the legal line.
 */
export const EMAIL_BRAND = {
  productName: 'SoftdigitIMS',
  legalName: 'Softdigit Consulting',
  supportEmail: 'office@softdigitconsulting.com',
  /** A PNG (Gmail does not show SVG), served with the web app's static files. */
  defaultLogoUrl: 'https://app.softdigitconsulting.com/email/logo.png',
  logoWidthPx: 120,
  logoHeightPx: 72,
} as const;

export const EMAIL_COLORS = {
  brand: '#2D2BB8',
  brandDark: '#1F1D8A',
  text: '#0F172A',
  body: '#334155',
  muted: '#64748B',
  faint: '#94A3B8',
  border: '#E2E8F0',
  panel: '#F8FAFC',
  page: '#F1F5F9',
  card: '#FFFFFF',
  warningText: '#92400E',
  warningPanel: '#FFFBEB',
  warningBorder: '#FCD34D',
  infoPanel: '#EEF2FF',
  infoBorder: '#C7D2FE',
} as const;

export const EMAIL_FONT = "'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

/** EMAIL_LOGO_URL overrides the logo address (a staging host, for example). */
export function emailLogoUrl(): string {
  const configured = process.env.EMAIL_LOGO_URL?.trim();
  return configured && /^https:\/\//i.test(configured) ? configured : EMAIL_BRAND.defaultLogoUrl;
}
