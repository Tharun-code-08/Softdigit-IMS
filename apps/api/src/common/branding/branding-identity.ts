/**
 * The name, address and GSTIN printed for a company or shop. What was saved under
 * Settings → Branding wins over the bare company and shop records, and a shop's own
 * branding or GSTIN wins over the company-wide one.
 */
export type BrandingIdentityProfile = {
  companyName?: string | null;
  gstNumber?: string | null;
  address?: string | null;
} | null | undefined;

export type BrandingIdentity = {
  companyName: string;
  address: string | null;
  gstin: string | null;
};

function firstFilled(...values: Array<string | null | undefined>): string | null {
  for (const value of values) {
    const text = value?.trim();
    if (text) return text;
  }
  return null;
}

export function resolveBrandingIdentity(args: {
  company: { companyName?: string | null; address?: string | null } | null | undefined;
  companyProfile?: BrandingIdentityProfile;
  shop?: { shopName?: string | null; address?: string | null; taxId?: string | null } | null;
  shopProfile?: BrandingIdentityProfile;
}): BrandingIdentity {
  const { company, companyProfile, shop, shopProfile } = args;
  return {
    companyName:
      firstFilled(shopProfile?.companyName, companyProfile?.companyName, company?.companyName, shop?.shopName) ?? 'Company',
    address: firstFilled(shopProfile?.address, companyProfile?.address, company?.address, shop?.address),
    gstin: firstFilled(shopProfile?.gstNumber, shop?.taxId, companyProfile?.gstNumber),
  };
}

/** Prisma select for the identity fields of a branding profile. */
export const BRANDING_IDENTITY_SELECT = { companyName: true, gstNumber: true, address: true } as const;
