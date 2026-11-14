import { BadRequestException } from '@nestjs/common';
import { GstSupplyType } from '@prisma/client';
import { gstStateCodeFromTaxId } from './gst-supply-type';
import { GST_STATES, gstStateCode, isGstStateCode } from './gst-states';

/** The state code a GSTIN starts with, when it is a GST state. */
function gstinState(taxId: string | null | undefined): string | null {
  const code = gstStateCodeFromTaxId(taxId);
  return code && isGstStateCode(code) ? code : null;
}

/** A shop's GST state: its GSTIN's, else its GST registration's. */
export function shopGstStateCode(shop: { taxId?: string | null; gstRegistration?: { stateCode: string } | null } | null | undefined): string | null {
  return gstinState(shop?.taxId) ?? shop?.gstRegistration?.stateCode ?? null;
}

/** A customer's or supplier's GST state: its GSTIN's, else the state in its address. */
export function partyGstStateCode(party: { taxId?: string | null; state?: string | null } | null | undefined): string | null {
  return gstinState(party?.taxId) ?? gstStateCode(party?.state);
}

/**
 * Where a sale is supplied, as a GST state code (its place of supply): as given; else the customer's
 * GSTIN state; else the state in the customer's address (where the goods go); else the shop's own state.
 * Over the counter (POS) an unregistered buyer is supplied at the shop, whatever their address says.
 */
export function placeOfSupplyFor(args: {
  given?: string | null;
  customer?: { taxId?: string | null; state?: string | null } | null;
  shopState: string | null;
  overTheCounter?: boolean;
}): string | null {
  if (args.given) return args.given;
  const registered = gstinState(args.customer?.taxId);
  if (registered) return registered;
  if (!args.overTheCounter) {
    const addressed = gstStateCode(args.customer?.state);
    if (addressed) return addressed;
  }
  return args.shopState;
}

/** In-state (CGST + SGST) or out-of-state (IGST): the shop's state against the other side's; either unknown is in-state. */
export function supplyTypeFor(shopState: string | null, otherState: string | null): GstSupplyType {
  if (!shopState || !otherState) return GstSupplyType.INTRA_STATE;
  return shopState === otherState ? GstSupplyType.INTRA_STATE : GstSupplyType.INTER_STATE;
}

const OFFERED = new Set(GST_STATES.filter((s) => !s.legacy).map((s) => s.code));

/** A place of supply sent by a client: a current GST state code (01 to 38, or 97), refused otherwise. */
export function parsePlaceOfSupply(value: string | null | undefined): string | null {
  const code = value?.trim() ?? '';
  if (!code) return null;
  if (!OFFERED.has(code)) throw new BadRequestException(`${code} is not a GST state code: give one from 01 to 38, or 97 for other territory`);
  return code;
}
