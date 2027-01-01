import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { AuditAction, EwayBillStatus, EwayTransportMode, Prisma } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { buildEwayBillPayload, normaliseVehicleNumber, TRANSPORT_MODE, VEHICLE_NUMBER } from '../compliance/gsp/eway-bill-payload';
import { portalDate } from '../compliance/gsp/einvoice-payload';
import { isValidGstin } from '../../common/utils/gstin';
import {
  EWB_CANCEL_REASONS,
  EWB_EXTENSION_REASONS,
  EWB_VEHICLE_REASONS,
  type EwayAbility,
  type EwayBillResult,
  type EwbCancelReason,
  type EwbExtensionReason,
  type EwbVehicleReason,
} from '../compliance/gsp/gst-portal.provider';
import { GstPortalService } from '../compliance/gsp/gst-portal.service';
import { GspProviderRegistry } from '../compliance/gsp/gsp-providers';
import { EWAY_LINES, EwayBillsService } from './eway-bills.service';

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const TRANSIT_TYPE = { ROAD: 'R', WAREHOUSE: 'W', OTHERS: 'O' } as const;
export type EwbTransitType = keyof typeof TRANSIT_TYPE;
const CANCEL_LABEL: Record<EwbCancelReason, string> = { DUPLICATE: 'Duplicate', ORDER_CANCELLED: 'Order cancelled', DATA_ENTRY_MISTAKE: 'Data entry mistake', OTHERS: 'Other' };
const p2002 = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

export type EwayPortalStatus = { enabled: boolean; gstin: string | null; provider: string | null; testOnly: boolean; abilities: EwayAbility[] };

/**
 * E-way bills through the GST portal provider (accounting roadmap slice 4.5b), for shops whose GSTIN has them switched
 * on (with verified credentials): a draft is generated on the portal, which issues its number and validity; a bill
 * generated there is cancelled there (within 24 hours), and its vehicle (Part B) changed there. Each call is logged
 * with the provider's. Drafts can still record a number generated on ewaybillgst.gov.in by hand. Since 4.5c a bill
 * generated there can also have its validity extended (from 8 hours before to 8 hours after it expires) and be handed
 * to another transporter.
 */
@Injectable()
export class EwayBillPortalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bills: EwayBillsService,
    private readonly portal: GstPortalService,
    private readonly providers: GspProviderRegistry,
    private readonly audit: AuditService,
  ) {}

  /** For each shop: whether its e-way bills go through the provider, under which GSTIN, whether they are tests, and what the provider can do. */
  async statusForShops(shopIds: string[]): Promise<Map<string, EwayPortalStatus>> {
    const unique = [...new Set(shopIds)];
    if (!unique.length) return new Map();
    const shops = await this.prisma.shop.findMany({
      where: { id: { in: unique } },
      select: { id: true, gstRegistration: { select: { gstin: true, isActive: true, ewaybillEnabled: true, gspProvider: true, gspVerifiedAt: true } } },
    });
    return new Map(
      shops.map((s) => {
        const r = s.gstRegistration;
        const enabled = Boolean(r?.isActive && r.ewaybillEnabled && r.gspVerifiedAt && r.gspProvider && this.providers.available().some((p) => p.name === r.gspProvider));
        return [s.id, { enabled, gstin: r?.gstin ?? null, provider: enabled ? r!.gspProvider : null, testOnly: enabled && this.providers.isTestOnly(r!.gspProvider), abilities: enabled ? this.providers.ewayAbilities(r!.gspProvider) : [] }];
      }),
    );
  }

  /** Generates a draft on the portal: it issues the number and validity, which the bill keeps. */
  async generate(user: RequestUser, id: string) {
    const bill = await this.bills.get(user, id);
    if (bill.status !== EwayBillStatus.DRAFT) throw new BadRequestException('E-way bill has already been generated or cancelled');
    const registration = await this.registrationOf(bill.shopId);
    if (!registration?.ewaybillEnabled || !registration.isActive) {
      throw new BadRequestException(`E-way bills are not generated through the GST portal for ${registration?.gstin ?? "this shop's GSTIN"}; record the number from ewaybillgst.gov.in instead`);
    }
    if (bill.fromGstin?.trim().toUpperCase() !== registration.gstin) {
      throw new BadRequestException(`The bill is dispatched from ${bill.fromGstin || 'no GSTIN'}, not the shop's ${registration.gstin}`);
    }
    const { payload, problems } = buildEwayBillPayload(bill);
    if (!payload) throw new BadRequestException({ message: `The e-way bill is not ready for the portal: ${problems.join(' ')}`, errors: problems });
    const other = await this.prisma.ewayBill.findFirst({
      where: { id: { not: id }, shopId: bill.shopId, documentType: bill.documentType, documentNumber: bill.documentNumber, status: EwayBillStatus.GENERATED },
      select: { ewayBillNumber: true },
    });
    if (other) throw new ConflictException(`${bill.documentNumber} already has e-way bill ${other.ewayBillNumber}`);

    let result: EwayBillResult;
    try {
      result = await this.portal.callWithSession(
        registration,
        { operation: 'GENERATE_EWB', documentId: bill.id },
        (provider, session) => provider.generateEwayBill(session, payload),
        (r) => ({ ewayBillNo: r.ewayBillNo, validUpto: r.validUpto?.toISOString() ?? null }),
      );
    } catch (error) {
      throw this.portal.refused(error, 'The GST portal did not generate the e-way bill');
    }
    try {
      // What the portal issued is recorded.
      const generated = await this.prisma.ewayBill.update({
        where: { id },
        data: {
          status: EwayBillStatus.GENERATED,
          ewayBillNumber: result.ewayBillNo,
          generatedAt: result.ewayBillDate,
          validUpto: result.validUpto,
          provider: registration.gspProvider,
          vehicleNumber: payload.vehicleNo ?? bill.vehicleNumber,
          updatedById: user.id,
        },
        include: EWAY_LINES,
      });
      await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'EWAY_BILL', entityId: id, newValues: { status: 'GENERATED', ewayBillNumber: result.ewayBillNo, provider: registration.gspProvider } });
      return generated;
    } catch (error) {
      if (p2002(error)) throw new ConflictException(`E-way bill ${result.ewayBillNo} is already recorded on another bill`);
      throw error;
    }
  }

  /** Cancels a bill generated through the portal, there (within 24 hours of its generation). */
  async cancel(user: RequestUser, id: string, dto: { reason: EwbCancelReason; remark: string }) {
    const bill = await this.bills.get(user, id);
    if (bill.status !== EwayBillStatus.GENERATED || !bill.provider) throw new BadRequestException('Only an e-way bill generated through the GST portal is cancelled there');
    if (!bill.generatedAt || Date.now() - bill.generatedAt.getTime() > DAY_MS) {
      throw new BadRequestException('The portal cancels an e-way bill only within 24 hours of its generation');
    }
    const remark = dto.remark.trim();
    if (!remark) throw new BadRequestException('Say why the e-way bill is cancelled');
    const registration = await this.portalRegistration(bill.shopId);
    try {
      await this.portal.callWithSession(
        registration,
        { operation: 'CANCEL_EWB', documentId: bill.id },
        (provider, session) => provider.cancelEwayBill(session, bill.ewayBillNumber, dto.reason, remark),
        (r) => ({ ewayBillNo: r.ewayBillNo, cancelledAt: r.cancelledAt.toISOString() }),
      );
    } catch (error) {
      throw this.portal.refused(error, 'The GST portal did not cancel the e-way bill');
    }
    const moved = await this.prisma.ewayBill.updateMany({
      where: { id, status: EwayBillStatus.GENERATED },
      data: { status: EwayBillStatus.CANCELLED, cancelledAt: new Date(), cancelReason: `${CANCEL_LABEL[dto.reason]}: ${remark}`.slice(0, 500), updatedById: user.id },
    });
    if (moved.count !== 1) throw new ConflictException('The e-way bill changed meanwhile; refresh');
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'EWAY_BILL', entityId: id, newValues: { status: 'CANCELLED', reason: dto.reason, remark } });
    return this.bills.get(user, id);
  }

  /** Changes the vehicle (Part B) of a live bill generated through the portal; the first Part B starts its validity. */
  async updateVehicle(
    user: RequestUser,
    id: string,
    dto: { vehicleNumber?: string; fromPlace: string; fromStateCode: string; reason: EwbVehicleReason; remark: string; transportMode?: EwayTransportMode; transDocNumber?: string; transDocDate?: string },
  ) {
    const bill = await this.bills.get(user, id);
    if (bill.status !== EwayBillStatus.GENERATED || !bill.provider) throw new BadRequestException("Only an e-way bill generated through the GST portal has its vehicle changed there");
    if (bill.validUpto && bill.validUpto.getTime() < Date.now()) throw new BadRequestException('The e-way bill has expired');
    const mode = dto.transportMode ?? bill.transportMode;
    const vehicleNumber = normaliseVehicleNumber(dto.vehicleNumber);
    if (mode === EwayTransportMode.ROAD && !VEHICLE_NUMBER.test(vehicleNumber)) {
      throw new BadRequestException(vehicleNumber ? `The vehicle number ${vehicleNumber} is not valid (like KA01AB1234)` : 'A vehicle number is needed by road');
    }
    if (mode !== EwayTransportMode.ROAD && (!dto.transDocNumber?.trim() || !dto.transDocDate)) {
      throw new BadRequestException('A transport document number and date are needed by rail, air or ship');
    }
    if (!dto.fromPlace.trim() || !/^\d{2}$/.test(dto.fromStateCode)) throw new BadRequestException('Give the place and state where the vehicle changes');
    const remark = dto.remark.trim();
    if (!remark) throw new BadRequestException('Say why the vehicle changes');
    const registration = await this.portalRegistration(bill.shopId);
    let updated: { validUpto: Date | null };
    try {
      updated = await this.portal.callWithSession(
        registration,
        { operation: 'UPDATE_EWB_VEHICLE', documentId: bill.id },
        (provider, session) =>
          provider.updateEwayBillVehicle(session, bill.ewayBillNumber, {
            ...(mode === EwayTransportMode.ROAD ? { vehicleNo: vehicleNumber } : {}),
            fromPlace: dto.fromPlace.trim().slice(0, 50),
            fromState: Number(dto.fromStateCode),
            reasonCode: EWB_VEHICLE_REASONS[dto.reason],
            reasonRem: remark.slice(0, 50),
            ...(dto.transDocNumber?.trim() ? { transDocNo: dto.transDocNumber.trim().slice(0, 15) } : {}),
            ...(dto.transDocDate ? { transDocDate: portalDate(new Date(dto.transDocDate)) } : {}),
            transMode: TRANSPORT_MODE[mode],
          }),
        (r) => ({ ewayBillNo: r.ewayBillNo, validUpto: r.validUpto?.toISOString() ?? null }),
      );
    } catch (error) {
      throw this.portal.refused(error, "The GST portal did not change the e-way bill's vehicle");
    }
    await this.prisma.ewayBill.update({
      where: { id },
      data: {
        transportMode: mode,
        vehicleNumber: mode === EwayTransportMode.ROAD ? vehicleNumber : bill.vehicleNumber,
        transDocNumber: dto.transDocNumber?.trim() || bill.transDocNumber,
        transDocDate: dto.transDocDate ? new Date(dto.transDocDate) : bill.transDocDate,
        validUpto: updated.validUpto ?? bill.validUpto,
        updatedById: user.id,
      },
    });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'EWAY_BILL', entityId: id, newValues: { vehicleNumber, transportMode: mode, reason: dto.reason, remark } });
    return this.bills.get(user, id);
  }

  /**
   * Extends a live bill's validity on the portal, for the distance still to go, from where the goods are: moving (with
   * the vehicle by road, or the transport document) or held in transit. Allowed from 8 hours before to 8 hours after
   * it expires.
   */
  async extend(
    user: RequestUser,
    id: string,
    dto: {
      remainingDistance: number;
      fromPlace: string;
      fromStateCode: string;
      fromPincode: string;
      reason: EwbExtensionReason;
      remark: string;
      consignmentStatus: 'IN_MOVEMENT' | 'IN_TRANSIT';
      transitType?: EwbTransitType;
      vehicleNumber?: string;
      transportMode?: EwayTransportMode;
      transDocNumber?: string;
      transDocDate?: string;
    },
  ) {
    const bill = await this.bills.get(user, id);
    if (bill.status !== EwayBillStatus.GENERATED || !bill.provider) throw new BadRequestException('Only an e-way bill generated through the GST portal has its validity extended there');
    if (!bill.validUpto) throw new BadRequestException('The e-way bill has no validity yet: enter its vehicle (Part B) first');
    const expiry = bill.validUpto.getTime();
    if (Date.now() < expiry - 8 * HOUR_MS || Date.now() > expiry + 8 * HOUR_MS) {
      throw new BadRequestException(`The portal extends an e-way bill only from 8 hours before to 8 hours after it expires (${bill.validUpto.toISOString()})`);
    }
    if (!Number.isInteger(dto.remainingDistance) || dto.remainingDistance < 1 || dto.remainingDistance > 4000) throw new BadRequestException('The remaining distance must be 1 to 4,000 km');
    if (!/^[1-9]\d{5}$/.test(dto.fromPincode.trim())) throw new BadRequestException('Give the PIN code where the goods are');
    if (!dto.fromPlace.trim() || !/^\d{2}$/.test(dto.fromStateCode)) throw new BadRequestException('Give the place and state where the goods are');
    const remark = dto.remark.trim();
    if (!remark) throw new BadRequestException('Say why the validity is extended');
    const moving = dto.consignmentStatus === 'IN_MOVEMENT';
    const mode = dto.transportMode ?? bill.transportMode;
    const vehicleNumber = normaliseVehicleNumber(dto.vehicleNumber);
    if (moving && mode === EwayTransportMode.ROAD && !VEHICLE_NUMBER.test(vehicleNumber)) throw new BadRequestException('Moving goods by road need a valid vehicle number (like KA01AB1234)');
    if (moving && mode !== EwayTransportMode.ROAD && (!dto.transDocNumber?.trim() || !dto.transDocDate)) throw new BadRequestException('Moving goods by rail, air or ship need the transport document number and date');
    if (!moving && !dto.transitType) throw new BadRequestException('Goods in transit need the transit type (road, warehouse or other)');
    const registration = await this.portalRegistration(bill.shopId);
    let extended: { validUpto: Date };
    try {
      extended = await this.portal.callWithSession(
        registration,
        { operation: 'EXTEND_EWB', documentId: bill.id },
        (provider, session) =>
          provider.extendEwayBill(session, bill.ewayBillNumber, {
            ...(moving && mode === EwayTransportMode.ROAD ? { vehicleNo: vehicleNumber } : {}),
            fromPlace: dto.fromPlace.trim().slice(0, 50),
            fromState: Number(dto.fromStateCode),
            fromPincode: Number(dto.fromPincode.trim()),
            remainingDistance: dto.remainingDistance,
            ...(dto.transDocNumber?.trim() ? { transDocNo: dto.transDocNumber.trim().slice(0, 15) } : {}),
            ...(dto.transDocDate ? { transDocDate: portalDate(new Date(dto.transDocDate)) } : {}),
            transMode: moving ? TRANSPORT_MODE[mode] : '5',
            extnRsnCode: EWB_EXTENSION_REASONS[dto.reason],
            extnRemarks: remark.slice(0, 50),
            consignmentStatus: moving ? 'M' : 'T',
            ...(!moving && dto.transitType ? { transitType: TRANSIT_TYPE[dto.transitType] } : {}),
          }),
        (r) => ({ ewayBillNo: r.ewayBillNo, validUpto: r.validUpto.toISOString() }),
      );
    } catch (error) {
      throw this.portal.refused(error, "The GST portal did not extend the e-way bill's validity");
    }
    await this.prisma.ewayBill.update({
      where: { id },
      data: {
        status: EwayBillStatus.GENERATED,
        validUpto: extended.validUpto,
        transportMode: mode,
        ...(moving && mode === EwayTransportMode.ROAD ? { vehicleNumber } : {}),
        ...(dto.transDocNumber?.trim() ? { transDocNumber: dto.transDocNumber.trim() } : {}),
        ...(dto.transDocDate ? { transDocDate: new Date(dto.transDocDate) } : {}),
        updatedById: user.id,
      },
    });
    await this.audit.logTenant(user, {
      action: AuditAction.UPDATE,
      entityType: 'EWAY_BILL',
      entityId: id,
      newValues: { validUpto: extended.validUpto.toISOString(), remainingDistance: dto.remainingDistance, reason: dto.reason, remark },
    });
    return this.bills.get(user, id);
  }

  /** Hands a live bill generated through the portal to another transporter (their GSTIN or transporter ID). */
  async updateTransporter(user: RequestUser, id: string, dto: { transporterId: string; transporterName?: string }) {
    const bill = await this.bills.get(user, id);
    if (bill.status !== EwayBillStatus.GENERATED || !bill.provider) throw new BadRequestException('Only an e-way bill generated through the GST portal changes transporter there');
    if (bill.validUpto && bill.validUpto.getTime() < Date.now()) throw new BadRequestException('The e-way bill has expired');
    const transporterId = dto.transporterId.trim().toUpperCase();
    if (!/^\d{2}[A-Z0-9]{13}$/.test(transporterId)) throw new BadRequestException("The transporter ID is the transporter's GSTIN or 15-character transporter ID");
    const registration = await this.portalRegistration(bill.shopId);
    try {
      await this.portal.callWithSession(
        registration,
        { operation: 'UPDATE_EWB_TRANSPORTER', documentId: bill.id },
        (provider, session) => provider.updateEwayBillTransporter(session, bill.ewayBillNumber, transporterId),
        (r) => ({ ewayBillNo: r.ewayBillNo, transporterId: r.transporterId }),
      );
    } catch (error) {
      throw this.portal.refused(error, 'The GST portal did not change the transporter');
    }
    await this.prisma.ewayBill.update({
      where: { id },
      data: {
        transporterId,
        transporterGstin: isValidGstin(transporterId) ? transporterId : bill.transporterGstin,
        transporterName: dto.transporterName?.trim() || bill.transporterName,
        updatedById: user.id,
      },
    });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'EWAY_BILL', entityId: id, newValues: { transporterId, transporterName: dto.transporterName?.trim() || null } });
    return this.bills.get(user, id);
  }

  private registrationOf(shopId: string) {
    return this.prisma.shop
      .findUnique({
        where: { id: shopId },
        select: { gstRegistration: { select: { id: true, companyId: true, gstin: true, isActive: true, ewaybillEnabled: true, gspProvider: true, gspUsername: true } } },
      })
      .then((shop) => shop?.gstRegistration ?? null);
  }

  /** The shop's registration, to reach the portal for a bill already generated there (even if the switch is off now). */
  private async portalRegistration(shopId: string) {
    const registration = await this.registrationOf(shopId);
    if (!registration) throw new BadRequestException("The shop has no GST registration to reach the portal with");
    return registration;
  }
}

/** The reason codes, for validation. */
export const EWB_CANCEL_REASON_KEYS = Object.keys(EWB_CANCEL_REASONS) as EwbCancelReason[];
export const EWB_VEHICLE_REASON_KEYS = Object.keys(EWB_VEHICLE_REASONS) as EwbVehicleReason[];
