/**
 * The GST portal, through a GST Suvidha Provider (GSP): e-invoices (IRN) from the Invoice Registration Portal and
 * e-way bills from the e-way bill system, and taxpayer (GSTIN) details. Each provider (a licensed GSP's API)
 * implements this; the mock one behaves like the portal for development and tests until a provider is chosen.
 */

/** A provider's sign-in for one GSTIN. */
export type GspCredentials = { gstin: string; username: string; password: string };

/**
 * A signed-in session; providers' tokens last a few hours. `credentials` is kept only by providers that send the
 * GSTIN's API user with every call (Adaequare): it lives in memory with the session and is never logged.
 */
export type GspSession = { gstin: string; token: string; expiresAt: Date; credentials?: GspCredentials };

/**
 * The e-invoice's supply type: B2B, a supply to an SEZ with or without payment of IGST, an export with or without it,
 * or a deemed export (slice 9.3b).
 */
export type EinvoiceSupplyType = 'B2B' | 'SEZWP' | 'SEZWOP' | 'EXPWP' | 'EXPWOP' | 'DEXP';

/** An export's details: the shipping bill and port (sent together), the country's two-letter code, its currency. */
export type EinvoiceExportDetails = { ShipBNo?: string; ShipBDt?: string; Port?: string; RefClm?: 'Y' | 'N'; ForCur?: string; CntCode?: string };

/** The e-invoice schema (NIC, version 1.1) as sent to the portal. Amounts are rupees to the paisa. */
export type EinvoicePayload = {
  Version: '1.1';
  TranDtls: { TaxSch: 'GST'; SupTyp: EinvoiceSupplyType; RegRev: 'Y' | 'N'; IgstOnIntra: 'N' };
  DocDtls: { Typ: 'INV' | 'CRN' | 'DBN'; No: string; Dt: string };
  SellerDtls: EinvoiceParty;
  BuyerDtls: EinvoiceParty & { Pos: string };
  ItemList: EinvoiceItem[];
  ValDtls: { AssVal: number; CgstVal: number; SgstVal: number; IgstVal: number; CesVal: number; Discount: number; RndOffAmt: number; TotInvVal: number };
  RefDtls?: { PrecDocDtls: { InvNo: string; InvDt: string }[] };
  ExpDtls?: EinvoiceExportDetails;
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

/** An e-way bill (the e-way bill system's JSON) as sent to the portal. Amounts are rupees to the paisa. */
export type EwayBillPayload = {
  supplyType: 'O' | 'I';
  subSupplyType: string;
  subSupplyDesc?: string;
  docType: 'INV' | 'BIL' | 'CHL' | 'CNT' | 'BOE' | 'OTH';
  docNo: string;
  docDate: string;
  fromGstin: string;
  fromTrdName: string;
  fromAddr1: string;
  fromAddr2?: string;
  fromPlace: string;
  fromPincode: number;
  fromStateCode: number;
  actFromStateCode: number;
  toGstin: string;
  toTrdName: string;
  toAddr1: string;
  toAddr2?: string;
  toPlace: string;
  toPincode: number;
  toStateCode: number;
  actToStateCode: number;
  transactionType: 1 | 2 | 3 | 4;
  totalValue: number;
  cgstValue: number;
  sgstValue: number;
  igstValue: number;
  cessValue: number;
  cessNonAdvolValue: number;
  otherValue: number;
  totInvValue: number;
  transporterId?: string;
  transporterName?: string;
  transMode: '1' | '2' | '3' | '4';
  transDistance: number;
  transDocNo?: string;
  transDocDate?: string;
  vehicleNo?: string;
  vehicleType?: 'R' | 'O';
  itemList: EwayBillItemPayload[];
};

export type EwayBillItemPayload = {
  itemNo: number;
  productName: string;
  productDesc?: string;
  hsnCode: number;
  quantity: number;
  qtyUnit: string;
  taxableAmount: number;
  sgstRate: number;
  cgstRate: number;
  igstRate: number;
  cessRate: number;
  cessNonadvol: number;
};

/** What the portal returns for an e-way bill: its number, when it was made, and until when it is valid (once Part B is in). */
export type EwayBillResult = { ewayBillNo: string; ewayBillDate: Date; validUpto: Date | null };

/** A change of vehicle (Part B): where it happens, why, and the transport document for rail, air or ship. */
export type EwayVehicleUpdate = {
  vehicleNo?: string;
  fromPlace: string;
  fromState: number;
  reasonCode: string;
  reasonRem: string;
  transDocNo?: string;
  transDocDate?: string;
  transMode: '1' | '2' | '3' | '4';
};

/** The e-way bill system's reasons for cancelling a bill (its order differs from the IRN's). */
export const EWB_CANCEL_REASONS = { DUPLICATE: '1', ORDER_CANCELLED: '2', DATA_ENTRY_MISTAKE: '3', OTHERS: '4' } as const;
export type EwbCancelReason = keyof typeof EWB_CANCEL_REASONS;

/** The e-way bill system's reasons for changing the vehicle. */
export const EWB_VEHICLE_REASONS = { BREAKDOWN: '1', TRANSHIPMENT: '2', OTHERS: '3', FIRST_TIME: '4' } as const;
export type EwbVehicleReason = keyof typeof EWB_VEHICLE_REASONS;

/** A taxpayer as the GST portal knows them: who, under what registration, where, and whether still registered. */
export type GstinDetails = {
  gstin: string;
  legalName: string;
  tradeName: string | null;
  status: GstinStatus;
  /** Regular, Composition, SEZ Unit… */
  registrationType: string;
  /** Proprietorship, Partnership, Private Limited Company… */
  constitution: string;
  /** The principal place of business. */
  address: string;
  city: string;
  stateCode: string;
  pincode: string;
  registeredOn: Date | null;
  cancelledOn: Date | null;
};
export const GSTIN_STATUSES = ['ACTIVE', 'CANCELLED', 'SUSPENDED', 'INACTIVE'] as const;
export type GstinStatus = (typeof GSTIN_STATUSES)[number];

/**
 * Extending an e-way bill's validity (allowed from 8 hours before to 8 hours after it expires): where the goods are,
 * how far they still have to go, and whether they are moving (with the vehicle or transport document) or held in
 * transit (on the road, in a warehouse or elsewhere).
 */
export type EwayExtension = {
  vehicleNo?: string;
  fromPlace: string;
  fromState: number;
  fromPincode: number;
  remainingDistance: number;
  transDocNo?: string;
  transDocDate?: string;
  /** 1 road, 2 rail, 3 air, 4 ship, 5 in transit. */
  transMode: '1' | '2' | '3' | '4' | '5';
  extnRsnCode: string;
  extnRemarks: string;
  /** M moving, T in transit. */
  consignmentStatus: 'M' | 'T';
  /** In transit: R on the road, W in a warehouse, O elsewhere. */
  transitType?: 'R' | 'W' | 'O';
};

/** The e-way bill system's reasons for extending a bill's validity. */
export const EWB_EXTENSION_REASONS = { NATURAL_CALAMITY: '1', LAW_AND_ORDER: '2', TRANSHIPMENT: '4', ACCIDENT: '5', OTHERS: '99' } as const;
export type EwbExtensionReason = keyof typeof EWB_EXTENSION_REASONS;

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

/** What a provider can do with e-way bills. A screen offers only these; the methods for the rest refuse. */
export type EwayAbility = 'generate' | 'cancel' | 'vehicle' | 'extend' | 'transporter';

export interface GstPortalProvider {
  /** The provider's key, as stored on the registration (gsp_provider). */
  readonly name: string;
  readonly ewayAbilities: readonly EwayAbility[];
  /** Signs in; refuses wrong credentials with a GspError. */
  authenticate(credentials: GspCredentials): Promise<GspSession>;
  /** Registers an e-invoice; a document already registered returns its existing IRN. */
  generateIrn(session: GspSession, payload: EinvoicePayload): Promise<IrnResult>;
  /** Cancels an IRN (the portal allows it within 24 hours of the acknowledgement). */
  cancelIrn(session: GspSession, irn: string, reason: IrnCancelReason, remark: string): Promise<{ irn: string; cancelledAt: Date }>;
  /** Generates an e-way bill; a document already on one returns that bill. */
  generateEwayBill(session: GspSession, payload: EwayBillPayload): Promise<EwayBillResult>;
  /** Cancels an e-way bill (the portal allows it within 24 hours of generation). */
  cancelEwayBill(session: GspSession, ewayBillNo: string, reason: EwbCancelReason, remark: string): Promise<{ ewayBillNo: string; cancelledAt: Date }>;
  /** Updates Part B (the vehicle) of a live e-way bill; entering Part B the first time starts its validity. */
  updateEwayBillVehicle(session: GspSession, ewayBillNo: string, update: EwayVehicleUpdate): Promise<{ ewayBillNo: string; validUpto: Date | null; updatedAt: Date }>;
  /** Extends a live e-way bill's validity (within 8 hours of its expiry) for the distance still to go. */
  extendEwayBill(session: GspSession, ewayBillNo: string, extension: EwayExtension): Promise<{ ewayBillNo: string; validUpto: Date; updatedAt: Date }>;
  /** Hands a live e-way bill to another transporter (their GSTIN or transporter ID). */
  updateEwayBillTransporter(session: GspSession, ewayBillNo: string, transporterId: string): Promise<{ ewayBillNo: string; transporterId: string; updatedAt: Date }>;
  /** A taxpayer's details by GSTIN. */
  lookupGstin(session: GspSession, gstin: string): Promise<GstinDetails>;
}
