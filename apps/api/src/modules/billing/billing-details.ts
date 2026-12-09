import { BadRequestException } from '@nestjs/common';
import { isGstStateCode } from '../../common/utils/gst-states';
import { isValidGstin } from '../../common/utils/gstin';

/** What the buyer confirms for the GST invoice. Every field is optional: a buyer without a GSTIN gets a normal invoice. */
export type BillingDetails = {
  legalName: string | null;
  gstin: string | null;
  stateCode: string | null;
  address: string | null;
};

export type BillingDetailsInput = {
  legalName?: string | null;
  gstin?: string | null;
  stateCode?: string | null;
  address?: string | null;
};

const clean = (value: string | null | undefined, max: number): string | null => {
  const text = value?.replace(/\s+/g, ' ').trim() ?? '';
  return text ? text.slice(0, max) : null;
};

/**
 * Checks what the buyer typed and returns what to store, or null when nothing was given. A GSTIN must be a real one
 * (the check character is verified); the state is taken from it when not given and must agree with it when given.
 */
export function normalizeBillingDetails(input: BillingDetailsInput | null | undefined): BillingDetails | null {
  if (!input) return null;
  const gstin = clean(input.gstin, 15)?.toUpperCase().replace(/\s/g, '') ?? null;
  if (gstin && !isValidGstin(gstin)) throw new BadRequestException('That GSTIN is not valid. Check it and try again.');
  let stateCode = clean(input.stateCode, 2);
  if (stateCode && !isGstStateCode(stateCode)) throw new BadRequestException('Choose a valid state.');
  if (gstin) {
    if (stateCode && stateCode !== gstin.slice(0, 2)) throw new BadRequestException('The state does not match the GSTIN.');
    stateCode = gstin.slice(0, 2);
  }
  const details: BillingDetails = {
    legalName: clean(input.legalName, 150),
    gstin,
    stateCode,
    address: clean(input.address, 300),
  };
  return Object.values(details).some((value) => value !== null) ? details : null;
}
