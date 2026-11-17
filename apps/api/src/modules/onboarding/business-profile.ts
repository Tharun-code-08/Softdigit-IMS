import { z } from 'zod';
import { isValidGstin } from '../../common/utils/gstin';

/** True when the runtime knows the IANA zone (Intl throws on unknown zones). */
function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function isLocale(value: string): boolean {
  try {
    return Intl.NumberFormat.supportedLocalesOf([value]).length > 0;
  } catch {
    return false;
  }
}

const text = (max: number) => z.string().trim().min(1, 'Required').max(max);

/**
 * The business profile collected by the setup wizard (step 1), plus the
 * operating preferences of step 2. Stored on tenant_onboarding; the company
 * name/address and the regional fields are also applied to the records that
 * already hold them (companies, tenant_regional_settings).
 */
export const businessProfileSchema = z
  .strictObject({
    businessName: text(150),
    industry: text(60),
    businessType: text(60),
    country: text(60),
    state: text(60),
    currency: z.string().regex(/^[A-Z]{3}$/, 'Use a three-letter currency code'),
    timeZone: z.string().refine(isTimeZone, 'Unknown time zone'),
    locale: z.string().max(35).refine(isLocale, 'Unknown locale').default('en-IN'),
    address: z.strictObject({
      line1: text(200),
      line2: z.string().trim().max(200).optional().default(''),
      city: text(80),
      postalCode: z.string().trim().regex(/^[A-Za-z0-9 -]{3,10}$/, 'Enter a valid postal code'),
    }),
    contact: z.strictObject({
      name: text(100),
      email: z.string().trim().toLowerCase().email('Enter a valid email address').max(254),
      phone: z.string().trim().regex(/^\+?[\d\s()-]{7,20}$/, 'Enter a valid phone number'),
    }),
    financialYearStartMonth: z.number().int().min(1).max(12),
    tax: z.strictObject({
      regime: z.enum(['GST', 'VAT', 'NONE']),
      registrationNumber: z.string().trim().max(20).optional().default(''),
      /** B1.1: the company's PAN and its legal name as registered for GST (both optional here). */
      pan: z.string().trim().toUpperCase().max(10).optional().default(''),
      legalName: z.string().trim().max(200).optional().default(''),
      pricesIncludeTax: z.boolean().default(false),
      defaultRate: z.number().min(0).max(100).default(0),
    }),
    operations: z
      .strictObject({
        costingMethod: z.enum(['AVERAGE', 'FIFO']).default('AVERAGE'),
        allowNegativeStock: z.literal(false).default(false),
        units: z.array(z.string().regex(/^[A-Z][A-Z0-9]{0,9}$/)).max(50).default([]),
        paymentMethods: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
      })
      .default({ costingMethod: 'AVERAGE', allowNegativeStock: false, units: [], paymentMethods: [] }),
  })
  .superRefine((value, ctx) => {
    if (value.tax.regime === 'GST') {
      if (value.currency !== 'INR') ctx.addIssue({ code: 'custom', path: ['tax', 'regime'], message: 'GST applies to INR accounts' });
      if (value.tax.registrationNumber && !isValidGstin(value.tax.registrationNumber)) {
        ctx.addIssue({ code: 'custom', path: ['tax', 'registrationNumber'], message: 'Not a valid GSTIN' });
      }
      if (value.tax.pan && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(value.tax.pan)) {
        ctx.addIssue({ code: 'custom', path: ['tax', 'pan'], message: 'Not a valid PAN' });
      } else if (value.tax.pan && value.tax.registrationNumber && isValidGstin(value.tax.registrationNumber) && value.tax.registrationNumber.toUpperCase().slice(2, 12) !== value.tax.pan) {
        ctx.addIssue({ code: 'custom', path: ['tax', 'pan'], message: 'The PAN does not match the one inside the GSTIN' });
      }
    }
    if (value.tax.regime === 'NONE' && value.tax.defaultRate > 0) {
      ctx.addIssue({ code: 'custom', path: ['tax', 'defaultRate'], message: 'No tax regime: the default rate must be 0' });
    }
  });

export type BusinessProfileInput = z.input<typeof businessProfileSchema>;
export type BusinessProfileData = z.output<typeof businessProfileSchema>;

export type ProfileIssue = { path: string; message: string };

export function parseProfile(input: unknown): { ok: true; value: BusinessProfileData } | { ok: false; issues: ProfileIssue[] } {
  const result = businessProfileSchema.safeParse(input);
  if (result.success) return { ok: true, value: result.data };
  return { ok: false, issues: result.error.issues.map((i) => ({ path: i.path.map(String).join('.'), message: i.message })) };
}

/** Addresses as one line, the way companies.address stores them. */
export function addressLine(profile: BusinessProfileData): string {
  const a = profile.address;
  return [a.line1, a.line2, a.city, profile.state, a.postalCode, profile.country].filter((part) => part && part.trim()).join(', ');
}
