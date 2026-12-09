import { z } from 'zod';

/** Where a "Talk to us" request came from. The API stores it with the lead. */
export type LeadSource = 'enterprise_card' | 'demo_button' | 'contact_page' | 'pricing_page';

export const BUSINESS_TYPES = [
  { value: 'retail', label: 'Retail shop' },
  { value: 'wholesale', label: 'Wholesale' },
  { value: 'distribution', label: 'Distribution' },
  { value: 'warehouse', label: 'Warehouse' },
  { value: 'manufacturing', label: 'Manufacturing' },
  { value: 'other', label: 'Other' },
] as const;

export const CALL_TIMES = [
  { value: 'morning', label: 'Morning' },
  { value: 'afternoon', label: 'Afternoon' },
  { value: 'evening', label: 'Evening' },
  { value: 'any', label: 'Any time' },
] as const;

/** Same pattern the API checks, so a number that passes here is not refused there. */
export const LEAD_PHONE_PATTERN = /^\+?[0-9][0-9 ()-]{6,19}$/;

export const SUPPORT_HOURS = 'Monday to Saturday, 10 am to 7 pm India time';
export const LEAD_THANKS = 'Thank you. Our team will call you within one working day, Monday to Saturday, 10 am to 7 pm.';

const businessTypeValues = BUSINESS_TYPES.map((t) => t.value) as string[];
const callTimeValues = CALL_TIMES.map((t) => t.value) as string[];

/** An optional whole number the person types: blank is fine, otherwise an integer in range. */
const optionalCount = (label: string, max: number) =>
  z.string().trim().refine(
    (v) => v === '' || (/^\d+$/.test(v) && Number(v) <= max),
    `${label} must be a whole number from 0 to ${max.toLocaleString('en-IN')}`,
  );

/**
 * The form keeps every field as text (a number box is text until it is sent), so blank stays blank.
 * `buildLeadPayload` turns it into what the API takes.
 */
export const leadFormSchema = z.object({
  name: z.string().trim().min(2, 'Enter your name (at least 2 letters)').max(100, 'Name can be at most 100 characters'),
  businessName: z.string().trim().min(2, 'Enter your business name (at least 2 letters)').max(150, 'Business name can be at most 150 characters'),
  phone: z.string().trim().regex(LEAD_PHONE_PATTERN, 'Enter a valid phone number, for example 98765 43210'),
  email: z.string().trim().min(1, 'Enter your email address').email('Enter a valid email address'),
  city: z.string().trim().max(100, 'City can be at most 100 characters'),
  businessType: z.string().refine((v) => v === '' || businessTypeValues.includes(v), 'Choose one of the options'),
  shops: optionalCount('Number of shops', 1000),
  users: optionalCount('Number of users', 10000),
  currentSoftware: z.string().trim().max(100, 'Software can be at most 100 characters'),
  message: z.string().trim().max(1000, 'Message can be at most 1,000 characters'),
  preferredCall: z.string().refine((v) => v === '' || callTimeValues.includes(v), 'Choose one of the options'),
});

export type LeadFormValues = z.output<typeof leadFormSchema>;

export const EMPTY_LEAD_FORM: LeadFormValues = {
  name: '',
  businessName: '',
  phone: '',
  email: '',
  city: '',
  businessType: '',
  shops: '',
  users: '',
  currentSoftware: '',
  message: '',
  preferredCall: '',
};

export type LeadPayload = {
  name: string;
  businessName: string;
  phone: string;
  email: string;
  city?: string;
  businessType?: (typeof BUSINESS_TYPES)[number]['value'];
  shops?: number;
  users?: number;
  currentSoftware?: string;
  message?: string;
  preferredCall?: (typeof CALL_TIMES)[number]['value'];
  source: LeadSource;
  turnstileToken?: string;
  /** The trap field. People never see it, so a person's request always sends it empty. */
  website: string;
};

/** What the API takes: blank optional fields left out, counts as numbers, the trap field empty. */
export function buildLeadPayload(values: LeadFormValues, source: LeadSource, turnstileToken?: string): LeadPayload {
  const text = (v: string) => (v.trim() === '' ? undefined : v.trim());
  const count = (v: string) => (v.trim() === '' ? undefined : Number(v.trim()));
  const payload: LeadPayload = {
    name: values.name.trim(),
    businessName: values.businessName.trim(),
    phone: values.phone.trim(),
    email: values.email.trim(),
    source,
    website: '',
  };
  const city = text(values.city);
  if (city) payload.city = city;
  if (values.businessType) payload.businessType = values.businessType as LeadPayload['businessType'];
  const shops = count(values.shops);
  if (shops !== undefined) payload.shops = shops;
  const users = count(values.users);
  if (users !== undefined) payload.users = users;
  const currentSoftware = text(values.currentSoftware);
  if (currentSoftware) payload.currentSoftware = currentSoftware;
  const message = text(values.message);
  if (message) payload.message = message;
  if (values.preferredCall) payload.preferredCall = values.preferredCall as LeadPayload['preferredCall'];
  if (turnstileToken) payload.turnstileToken = turnstileToken;
  return payload;
}

export const LEAD_TOO_MANY_REQUESTS = 'You have sent this too often. Please wait a minute and try again.';
export const LEAD_FALLBACK_ERROR = 'We could not send your details. Please try again in a moment.';

/**
 * The WhatsApp link for the sales number, or null. The number is the build-time variable
 * VITE_SALES_WHATSAPP: digits only with the country code (for example 919876543210); anything else is ignored.
 * Read when called, not when the module loads, so a test can set it.
 */
export function salesWhatsAppUrl(raw: string | undefined = import.meta.env.VITE_SALES_WHATSAPP): string | null {
  const number = raw?.trim();
  if (!number || !/^\d{8,15}$/.test(number)) return null;
  const text = encodeURIComponent('Hi, I would like to know more about SoftdigitIMS');
  return `https://wa.me/${number}?text=${text}`;
}
