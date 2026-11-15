/**
 * The GST portal, through a GST Suvidha Provider (GSP): e-invoices (IRN) from the Invoice Registration Portal now;
 * e-way bills and GSTIN lookups in later slices. Each provider (a licensed GSP's API) implements this; the mock one
 * behaves like the portal for development and tests until a provider is chosen.
 */

/** A provider's sign-in for one GSTIN. */
export type GspCredentials = { gstin: string; username: string; password: string };

/** A signed-in session; providers' tokens last a few hours. */
export type GspSession = { gstin: string; token: string; expiresAt: Date };

/** The e-invoice schema (NIC, version 1.1) as sent to the portal. Amounts are rupees to the paisa. */
export type EinvoicePayload = {
  Version: '1.1';
  TranDtls: { TaxSch: 'GST'; SupTyp: 'B2B'; RegRev: 'Y' | 'N'; IgstOnIntra: 'N' };
  DocDtls: { Typ: 'INV' | 'CRN' | 'DBN'; No: string; Dt: string };
  SellerDtls: EinvoiceParty;
  BuyerDtls: EinvoiceParty & { Pos: string };
  ItemList: EinvoiceItem[];
  ValDtls: { AssVal: number; CgstVal: number; SgstVal: number; IgstVal: number; CesVal: number; Discount: number; RndOffAmt: number; TotInvVal: number };
  RefDtls?: { PrecDocDtls: { InvNo: string; InvDt: string }[] };
};

export type EinvoiceParty = { Gstin: string; LglNm: string; TrdNm?: string; Addr1: string; Loc: string; Pin: number; Stcd: string };

export type EinvoiceItem = {
  SlNo: string;
  PrdDesc: string;
  IsServc: 'Y' | 'N';
  HsnCd: string;
  Qty: number;
  Unit: string;
  UnitPrice: number;
  TotAmt: number;
  Discount: number;
  AssAmt: number;
  GstRt: number;
  IgstAmt: number;
  CgstAmt: number;
  SgstAmt: number;
  CesRt: number;
  CesAmt: number;
  CesNonAdvlAmt: number;
  TotItemVal: number;
};

/** What the portal returns for an e-invoice. */
export type IrnResult = {
  irn: string;
  ackNumber: string;
  ackDate: Date;
  /** The portal-signed e-invoice (a JWS). */
  signedInvoice: string;
  /** The portal-signed QR code content (a JWS) printed on the invoice. */
  signedQrCode: string;
};

/** The portal's reasons for cancelling an IRN. */
export const IRN_CANCEL_REASONS = { DUPLICATE: '1', DATA_ENTRY_MISTAKE: '2', ORDER_CANCELLED: '3', OTHERS: '4' } as const;
export type IrnCancelReason = keyof typeof IRN_CANCEL_REASONS;

/**
 * A provider or portal error: the portal's code and message. `retryable` errors (the portal or network unavailable)
 * are tried again; the rest (the e-invoice itself refused) wait for someone to fix the document and ask again.
 */
export class GspError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryable = false,
  ) {
    super(message);
    this.name = 'GspError';
  }
}

export interface GstPortalProvider {
  /** The provider's key, as stored on the registration (gsp_provider). */
  readonly name: string;
  /** Signs in; refuses wrong credentials with a GspError. */
  authenticate(credentials: GspCredentials): Promise<GspSession>;
  /** Registers an e-invoice; a document already registered returns its existing IRN. */
  generateIrn(session: GspSession, payload: EinvoicePayload): Promise<IrnResult>;
  /** Cancels an IRN (the portal allows it within 24 hours of the acknowledgement). */
  cancelIrn(session: GspSession, irn: string, reason: IrnCancelReason, remark: string): Promise<{ irn: string; cancelledAt: Date }>;
}
