/**
 * The business details: the name, the GSTIN and the address, held on the company, one shop and the
 * person's own record. Only what was changed is written, so one record's address never replaces
 * another's by accident. The server holds the real rules; these keep obviously wrong input off the
 * network. Pure rules, tested in business-details.test.ts.
 */

import type { FieldErrors } from '@/lib/errors';

/** The same shape the website checks: state, PAN, entity, "Z", check letter. */
const GSTIN_SHAPE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export type BusinessForm = { yourName: string; businessName: string; gstin: string; address: string };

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

/** The name a new workspace is given until somebody types that of the business. */
const GIVEN_NAME = /['’]s Workspace$/;
export const withoutGivenName = (companyName: string): string => (GIVEN_NAME.test(companyName) ? '' : companyName);

/** The shop whose address and GSTIN are shown: the one that the person works in, else the first that is open. */
export function businessShop<S extends { id: string; isActive: boolean }>(shops: readonly S[], workingShop: string): { shop: S | null; isOneOfSeveral: boolean } {
  const open = shops.filter(({ isActive }) => isActive);
  return { shop: open.find(({ id }) => id === workingShop) ?? open[0] ?? null, isOneOfSeveral: open.length > 1 };
}

const plain = (text: string) => text.trim().replace(/\s+/g, ' ');
const isAlike = (one: string, other: string) => plain(one) === plain(other);
/** What was typed and what the records hold after a save: the server takes out spaces that say nothing. */
export const BUSINESS_ALIKE = { yourName: isAlike, businessName: isAlike, address: isAlike, gstin: (one: string, other: string) => normalizeGstin(one) === normalizeGstin(other) };
export const BUSINESS_LABELS: Record<keyof BusinessForm, string> = { yourName: 'Your name', businessName: 'Business name', gstin: 'GSTIN', address: 'Address' };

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
export function businessProblems(form: BusinessForm, start: BusinessForm): FieldErrors {
  const problems: FieldErrors = {};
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

/**
 * What each of the three routes is sent; null for a record with nothing to change. `isAddressTyped`: the person has typed the address. What the form
 * shows is that of a shop, and never becomes that of the company by itself.
 */
export function businessRequests(form: BusinessForm, records: BusinessRecords, isAddressTyped: boolean): BusinessRequests {
  const yourName = form.yourName.trim();
  const businessName = form.businessName.trim();
  const address = form.address.trim();
  const gstin = normalizeGstin(form.gstin);
  const company: { companyName?: string; address?: string } = {};
  const shop: { address?: string; taxId?: string } = {};

  if (businessName !== records.companyName.trim()) company.companyName = businessName;
  const registered = records.companyAddress.trim();
  const branch = records.shopAddress?.trim() ?? null;
  // The company's own address follows what was typed only when it had none, or matched the shop's.
  if (isAddressTyped && address && address !== registered && (!registered || branch === null || registered === branch)) company.address = address;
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

/**
 * Which of the two is written first. The form shows the address of the shop, or that of the company while the shop has none, and after a save
 * that broke off it is compared with what it shows. So what it shows is written last: else the rest would pass for saved, and never be sent.
 * With no address on either, that of the shop goes first, as it is the one on the bills.
 */
export const isShopFirst = ({ shopAddress }: Pick<BusinessRecords, 'shopAddress'>): boolean => !shopAddress?.trim();

/** Where the note lives that a person still has to be asked for their business details. */
export const BUSINESS_PENDING_KEY = 'business_details_pending';
