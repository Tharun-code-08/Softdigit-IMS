import { isValidGstin } from '../../common/utils/gstin';

/**
 * B1.1 tax identity readiness: does the company have the identity GST documents
 * need (GSTIN, PAN, legal name, address and state for each registration)? Pure, so
 * the service only gathers what is already stored.
 */

const PAN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const PIN = /^[1-9][0-9]{5}$/;

export type TaxIdentityInput = {
  /** The company's own fields. */
  company: { name: string; address: string | null };
  /** PAN from the accounting settings, else from the onboarding profile. */
  pan: string | null;
  /** Legal name and state from the onboarding profile, used when there are no GST registrations. */
  profile: { legalName: string | null; state: string | null; postalCode: string | null };
  /** GST registrations (accounting); empty when GST setup has not been done. */
  registrations: { gstin: string; legalName: string | null; address: string | null; pincode: string | null; isActive: boolean; einvoiceEnabled: boolean; ewaybillEnabled: boolean }[];
  /** Each active shop's GSTIN field. */
  shops: { name: string; taxId: string | null }[];
  /** Whether e-way bills are switched on for the company. */
  ewayBillsOn: boolean;
};

export type TaxIdentityItem = { key: 'gstin' | 'pan' | 'legal_name' | 'address'; ok: boolean; title: string; detail: string };
export type TaxIdentity = {
  /** E-way bills or e-invoicing are on, so missing items should block go-live. */
  applies: boolean;
  ready: boolean;
  items: TaxIdentityItem[];
  gstins: string[];
};

/** The PAN inside a GSTIN (characters 3 to 12). */
export function panOfGstin(gstin: string): string {
  return gstin.slice(2, 12);
}

export function taxIdentity(input: TaxIdentityInput): TaxIdentity {
  const active = input.registrations.filter((r) => r.isActive);
  const gstins = Array.from(
    new Set([...active.map((r) => r.gstin), ...input.shops.map((s) => s.taxId ?? '')].map((g) => g.trim().toUpperCase()).filter((g) => isValidGstin(g))),
  );
  const items: TaxIdentityItem[] = [];

  const badShops = input.shops.filter((s) => s.taxId?.trim() && !isValidGstin(s.taxId));
  items.push({
    key: 'gstin',
    ok: gstins.length > 0 && badShops.length === 0,
    title: 'GSTIN',
    detail: badShops.length
      ? `Not a valid GSTIN on ${badShops.map((s) => s.name).join(', ')}.`
      : gstins.length
        ? gstins.join(', ')
        : 'Add the GSTIN under GST setup (or on the shop, if GST setup is not used).',
  });

  const pan = input.pan?.trim().toUpperCase() || null;
  const embedded = Array.from(new Set(gstins.map(panOfGstin)));
  let panItem: TaxIdentityItem;
  if (pan && !PAN.test(pan)) panItem = { key: 'pan', ok: false, title: 'PAN', detail: `${pan} is not a valid PAN.` };
  else if (pan && embedded.some((p) => p !== pan)) panItem = { key: 'pan', ok: false, title: 'PAN', detail: `PAN ${pan} does not match the PAN inside GSTIN ${gstins.find((g) => panOfGstin(g) !== pan)}.` };
  else if (pan) panItem = { key: 'pan', ok: true, title: 'PAN', detail: pan };
  else if (embedded.length === 1) panItem = { key: 'pan', ok: true, title: 'PAN', detail: `${embedded[0]} (from the GSTIN; enter it in accounting setup for TDS)` };
  else panItem = { key: 'pan', ok: false, title: 'PAN', detail: 'Enter the company PAN.' };
  items.push(panItem);

  if (active.length) {
    const noName = active.filter((r) => !r.legalName?.trim());
    items.push({
      key: 'legal_name',
      ok: noName.length === 0,
      title: 'Legal name',
      detail: noName.length ? `Add the legal name, as registered for GST, for ${noName.map((r) => r.gstin).join(', ')}.` : Array.from(new Set(active.map((r) => r.legalName!.trim()))).join(', '),
    });
    const noAddress = active.filter((r) => !r.address?.trim() || !PIN.test(r.pincode ?? ''));
    items.push({
      key: 'address',
      ok: noAddress.length === 0,
      title: 'Address and state',
      detail: noAddress.length ? `Add the address and PIN code for ${noAddress.map((r) => r.gstin).join(', ')}.` : 'Set for every registration; the state comes from each GSTIN.',
    });
  } else {
    const legal = input.profile.legalName?.trim();
    items.push({ key: 'legal_name', ok: Boolean(legal), title: 'Legal name', detail: legal || 'Add the legal name, as registered for GST.' });
    const hasAddress = Boolean(input.company.address?.trim()) && Boolean(input.profile.state?.trim());
    items.push({
      key: 'address',
      ok: hasAddress,
      title: 'Address and state',
      detail: hasAddress ? `${input.company.address!.trim()} (${input.profile.state!.trim()})` : 'Add the registered address and state.',
    });
  }

  const applies = input.ewayBillsOn || active.some((r) => r.einvoiceEnabled || r.ewaybillEnabled);
  return { applies, ready: items.every((i) => i.ok), items, gstins };
}
