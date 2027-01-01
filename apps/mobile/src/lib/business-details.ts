/**
 * The business details: the name, the GSTIN and the address, held on the company, one shop and the
 * person's own record. Only what was changed is written, so one record's address never replaces
 * another's by accident. The server holds the real rules; these keep obviously wrong input off the
 * network. Pure rules, tested in business-details.test.ts.
 */

/** The same shape the website checks: state, PAN, entity, "Z", check letter. */
const GSTIN_SHAPE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export type BusinessForm = { yourName: string; businessName: string; gstin: string; address: string };
export type BusinessProblems = Partial<Record<keyof BusinessForm, string>>;

/** What the three records hold now. `shopAddress` is null when there is no shop to write to. */
export type BusinessRecords = {
  yourName: string;
  /** Empty while the workspace still has the name it was given. */
  companyName: string;
  companyAddress: string;
  shopAddress: string | null;
  gstin: string;
};

export const normalizeGstin = (value: string): string => value.replace(/\s+/g, '').toUpperCase();

/** The form as it opens. */
export function businessStart(records: BusinessRecords): BusinessForm {
  return {
    yourName: records.yourName,
    businessName: records.companyName,
    gstin: records.gstin,
    address: records.shopAddress || records.companyAddress,
  };
}

/** The business needs a name; the other fields are checked only when they were changed. */
export function businessProblems(form: BusinessForm, start: BusinessForm): BusinessProblems {
  const problems: BusinessProblems = {};
  const yourName = form.yourName.trim();
  const businessName = form.businessName.trim();
  const address = form.address.trim();
  const gstin = normalizeGstin(form.gstin);
  if (yourName !== start.yourName.trim()) {
    if (!yourName) problems.yourName = 'Enter your name.';
    else if (yourName.length < 2 || yourName.length > 120) problems.yourName = 'Use 2 to 120 characters.';
  }
  if (businessName.length < 2 || businessName.length > 120) problems.businessName = businessName ? 'Use 2 to 120 characters.' : 'Enter the name of your business.';
  // A business that is not registered for GST has none.
  if (gstin && gstin !== normalizeGstin(start.gstin) && !GSTIN_SHAPE.test(gstin)) {
    problems.gstin = 'A GSTIN has 15 characters, like 29ABCDE1234F1Z5. Leave it empty if you have none.';
  }
  if (address !== start.address.trim() && (address.length < 3 || address.length > 255)) {
    problems.address = address ? 'Use 3 to 255 characters.' : 'Enter the address of your business.';
  }
  return problems;
}

export type BusinessRequests = {
  company: { companyName?: string; address?: string } | null;
  shop: { address?: string; taxId?: string } | null;
  profile: { name: string } | null;
};

const orNull = <T extends object>(value: T): T | null => (Object.keys(value).length > 0 ? value : null);

/** What each of the three routes is sent; null for a record with nothing to change. */
export function businessRequests(form: BusinessForm, records: BusinessRecords): BusinessRequests {
  const yourName = form.yourName.trim();
  const businessName = form.businessName.trim();
  const address = form.address.trim();
  const gstin = normalizeGstin(form.gstin);
  const company: { companyName?: string; address?: string } = {};
  const shop: { address?: string; taxId?: string } = {};

  if (businessName !== records.companyName.trim()) company.companyName = businessName;
  const registered = records.companyAddress.trim();
  const branch = records.shopAddress?.trim() ?? null;
  // The company's own address follows the form only when it had none, or matched the shop's.
  if (address && address !== registered && (!registered || branch === null || registered === branch)) company.address = address;
  if (branch !== null) {
    if (address && address !== branch) shop.address = address;
    // Sent empty when it was taken away.
    if (gstin !== normalizeGstin(records.gstin)) shop.taxId = gstin;
  }

  return {
    company: orNull(company),
    shop: orNull(shop),
    profile: yourName && yourName !== records.yourName.trim() ? { name: yourName } : null,
  };
}

/** Where the note lives that a person still has to be asked for their business details. */
export const BUSINESS_PENDING_KEY = 'business_details_pending';
