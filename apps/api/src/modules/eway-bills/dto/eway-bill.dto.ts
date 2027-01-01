import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  IsEnum,
  IsUUID,
  IsDateString,
  IsNumber,
  IsInt,
  Min,
  ValidateNested,
  IsArray,
  Matches,
  IsIn,
  IsNotEmpty,
  MaxLength,
  Max,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  EwayBillStatus,
  EwaySupplyType,
  EwaySubType,
  EwayTransactionType,
  EwayDocumentType,
  EwayTransportMode,
  EwayVehicleType,
} from '@prisma/client';

import { CursorPageDto } from '../../../common/dto/cursor-page.dto';

// ─── Item ────────────────────────────────────────────────────────────────────

export class EwayBillItemDto {
  @ApiPropertyOptional({ description: 'Product master ID (optional — free-text allowed)' })
  @IsUUID() @IsOptional() productId?: string;

  @ApiProperty({ example: 'Basmati Rice 5kg' })
  @IsString() productName: string;

  @ApiPropertyOptional({ example: 'Premium long-grain basmati rice' })
  @IsString() @IsOptional() description?: string;

  @ApiProperty({ example: '1006' })
  @IsString() hsnCode: string;

  @ApiProperty({ example: 10 })
  @IsNumber() @Min(0.001) quantity: number;

  @ApiProperty({ example: 'PCS' })
  @IsString() unit: string;

  @ApiProperty({ example: 5000 })
  @IsNumber() @Min(0) taxableAmount: number;

  @ApiProperty({ example: 5, description: 'Total GST rate (CGST+SGST or IGST)' })
  @IsNumber() @Min(0) gstRate: number;

  @ApiPropertyOptional({ example: 125 })
  @IsNumber() @Min(0) @IsOptional() cgst?: number;

  @ApiPropertyOptional({ example: 125 })
  @IsNumber() @Min(0) @IsOptional() sgst?: number;

  @ApiPropertyOptional({ example: 0 })
  @IsNumber() @Min(0) @IsOptional() igst?: number;

  @ApiPropertyOptional({ example: 0 })
  @IsNumber() @Min(0) @IsOptional() cess?: number;

  @ApiProperty({ example: 5250 })
  @IsNumber() @Min(0) total: number;
}

// ─── Create ──────────────────────────────────────────────────────────────────

export class CreateEwayBillDto {
  // Relations
  @ApiPropertyOptional() @IsUUID() @IsOptional() shopId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() invoiceId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() salesOrderId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() customerId?: string;

  // Transaction
  @ApiProperty({ enum: EwaySupplyType, default: 'OUTWARD' })
  @IsEnum(EwaySupplyType) @IsOptional() supplyType?: EwaySupplyType;

  @ApiProperty({ enum: EwaySubType, default: 'SUPPLY' })
  @IsEnum(EwaySubType) @IsOptional() subType?: EwaySubType;

  @ApiProperty({ enum: EwayTransactionType, default: 'REGULAR' })
  @IsEnum(EwayTransactionType) @IsOptional() transactionType?: EwayTransactionType;

  @ApiProperty({ enum: EwayDocumentType, default: 'TAX_INVOICE' })
  @IsEnum(EwayDocumentType) @IsOptional() documentType?: EwayDocumentType;

  @ApiProperty({ example: 'INV-2026-001' })
  @IsString() documentNumber: string;

  @ApiProperty({ example: '2026-06-16' })
  @IsDateString() documentDate: string;

  // Dispatch From
  @ApiPropertyOptional({ example: '29ABCDE1234F1Z5' }) @IsString() @IsOptional() fromGstin?: string;
  @ApiProperty({ example: 'Acme Retail Pvt Ltd' }) @IsString() fromName: string;
  @ApiPropertyOptional() @IsString() @IsOptional() fromAddress1?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() fromAddress2?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() fromPlace?: string;
  @ApiPropertyOptional({ example: '560001' }) @IsString() @IsOptional() fromPincode?: string;
  @ApiPropertyOptional({ example: '29' }) @IsString() @IsOptional() fromStateCode?: string;

  // Ship To
  @ApiPropertyOptional({ example: '27XYZAB5678G2A1' }) @IsString() @IsOptional() toGstin?: string;
  @ApiProperty({ example: 'ABC Traders' }) @IsString() toName: string;
  @ApiPropertyOptional() @IsString() @IsOptional() toAddress1?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() toAddress2?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() toPlace?: string;
  @ApiPropertyOptional({ example: '400001' }) @IsString() @IsOptional() toPincode?: string;
  @ApiPropertyOptional({ example: '27' }) @IsString() @IsOptional() toStateCode?: string;

  // Transport
  @ApiPropertyOptional() @IsString() @IsOptional() transporterGstin?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() transporterName?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() transporterId?: string;
  @ApiPropertyOptional({ enum: EwayTransportMode, default: 'ROAD' })
  @IsEnum(EwayTransportMode) @IsOptional() transportMode?: EwayTransportMode;
  @ApiPropertyOptional() @IsString() @IsOptional() transDocNumber?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() transDocDate?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() vehicleNumber?: string;
  @ApiPropertyOptional({ enum: EwayVehicleType, default: 'REGULAR' })
  @IsEnum(EwayVehicleType) @IsOptional() vehicleType?: EwayVehicleType;
  @ApiPropertyOptional() @IsInt() @Min(0) @IsOptional() distanceKm?: number;

  // Items
  @ApiPropertyOptional({ type: [EwayBillItemDto] })
  @IsArray() @ValidateNested({ each: true }) @Type(() => EwayBillItemDto) @IsOptional()
  items?: EwayBillItemDto[];

  @ApiPropertyOptional() @IsString() @IsOptional() remarks?: string;
}

// ─── Update ──────────────────────────────────────────────────────────────────

export class UpdateEwayBillDto {
  @ApiPropertyOptional({ enum: EwaySupplyType })
  @IsEnum(EwaySupplyType) @IsOptional() supplyType?: EwaySupplyType;

  @ApiPropertyOptional({ enum: EwaySubType })
  @IsEnum(EwaySubType) @IsOptional() subType?: EwaySubType;

  @ApiPropertyOptional({ enum: EwayTransactionType })
  @IsEnum(EwayTransactionType) @IsOptional() transactionType?: EwayTransactionType;

  @ApiPropertyOptional({ enum: EwayDocumentType })
  @IsEnum(EwayDocumentType) @IsOptional() documentType?: EwayDocumentType;

  @ApiPropertyOptional() @IsString() @IsOptional() documentNumber?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() documentDate?: string;

  @ApiPropertyOptional() @IsString() @IsOptional() fromGstin?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() fromName?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() fromAddress1?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() fromAddress2?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() fromPlace?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() fromPincode?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() fromStateCode?: string;

  @ApiPropertyOptional() @IsString() @IsOptional() toGstin?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() toName?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() toAddress1?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() toAddress2?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() toPlace?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() toPincode?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() toStateCode?: string;

  @ApiPropertyOptional() @IsString() @IsOptional() transporterGstin?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() transporterName?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() transporterId?: string;
  @ApiPropertyOptional({ enum: EwayTransportMode })
  @IsEnum(EwayTransportMode) @IsOptional() transportMode?: EwayTransportMode;
  @ApiPropertyOptional() @IsString() @IsOptional() transDocNumber?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() transDocDate?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() vehicleNumber?: string;
  @ApiPropertyOptional({ enum: EwayVehicleType })
  @IsEnum(EwayVehicleType) @IsOptional() vehicleType?: EwayVehicleType;
  @ApiPropertyOptional() @IsInt() @Min(0) @IsOptional() distanceKm?: number;

  @ApiPropertyOptional({ type: [EwayBillItemDto] })
  @IsArray() @ValidateNested({ each: true }) @Type(() => EwayBillItemDto) @IsOptional()
  items?: EwayBillItemDto[];

  @ApiPropertyOptional() @IsString() @IsOptional() remarks?: string;
}

// ─── From Invoice / Sales Order ──────────────────────────────────────────────

export class GenerateFromInvoiceDto {
  @ApiProperty({ description: 'Invoice to build the e-way bill from' })
  @IsUUID() invoiceId: string;

  @ApiPropertyOptional({ enum: EwayTransportMode, default: 'ROAD' })
  @IsEnum(EwayTransportMode) @IsOptional() transportMode?: EwayTransportMode;

  @ApiPropertyOptional() @IsString() @IsOptional() transporterGstin?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() transporterName?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() transDocNumber?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() transDocDate?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() vehicleNumber?: string;
  @ApiPropertyOptional({ enum: EwayVehicleType, default: 'REGULAR' })
  @IsEnum(EwayVehicleType) @IsOptional() vehicleType?: EwayVehicleType;
  @ApiPropertyOptional() @IsInt() @Min(0) @IsOptional() distanceKm?: number;

  // Exports (slice 9.3b): the goods go to the port of export, which the e-way bill is delivered to.
  @ApiPropertyOptional({ example: 'Chennai Port, Rajaji Salai', description: "Exports: the port of export's name or address" })
  @IsString() @IsOptional() @MaxLength(120) portAddress?: string;
  @ApiPropertyOptional({ example: 'Chennai', description: "Exports: the port of export's place" })
  @IsString() @IsOptional() @MaxLength(50) portPlace?: string;
  @ApiPropertyOptional({ example: '600001', description: "Exports: the port of export's PIN code" })
  @Matches(/^[1-9]\d{5}$/, { message: 'The port PIN code is 6 digits' }) @IsOptional() portPincode?: string;
  @ApiPropertyOptional({ example: '33', description: "Exports: the port of export's GST state code" })
  @Matches(/^\d{2}$/, { message: 'The port state is a 2-digit GST state code' }) @IsOptional() portStateCode?: string;

  @ApiPropertyOptional({ description: 'Client-supplied idempotency key (or the X-Idempotency-Key header): a repeat with the same key returns the e-way bill it made' })
  @IsString() @IsOptional() @MaxLength(200) idempotencyKey?: string;
}

// ─── From Delivery Note (B3.5d) ──────────────────────────────────────────────

export class GenerateFromDeliveryNoteDto {
  @ApiProperty({ description: 'Delivery note whose goods the e-way bill moves (a delivery challan)' })
  @IsUUID() deliveryNoteId: string;

  @ApiPropertyOptional({ enum: EwayTransportMode, default: 'ROAD' })
  @IsEnum(EwayTransportMode) @IsOptional() transportMode?: EwayTransportMode;

  @ApiPropertyOptional() @IsString() @IsOptional() transporterGstin?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() transporterName?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() transDocNumber?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() transDocDate?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() vehicleNumber?: string;
  @ApiPropertyOptional({ enum: EwayVehicleType, default: 'REGULAR' })
  @IsEnum(EwayVehicleType) @IsOptional() vehicleType?: EwayVehicleType;
  @ApiPropertyOptional() @IsInt() @Min(0) @IsOptional() distanceKm?: number;

  @ApiPropertyOptional({ description: 'Client-supplied idempotency key (or the X-Idempotency-Key header): a repeat with the same key returns the e-way bill it made' })
  @IsString() @IsOptional() @MaxLength(200) idempotencyKey?: string;
}

// ─── Record portal number ────────────────────────────────────────────────────

export class RecordEwayBillNumberDto {
  @ApiProperty({ example: '331009876543', description: '12-digit EWB number issued by ewaybillgst.gov.in' })
  @Matches(/^\d{12}$/, { message: 'E-way bill number must be the 12-digit number issued by the e-way bill portal' })
  ewayBillNumber: string;

  @ApiPropertyOptional({ description: 'Valid-until date/time shown on the portal' })
  @IsDateString() @IsOptional() validUpto?: string;

  @ApiPropertyOptional({ description: 'Generation date/time shown on the portal' })
  @IsDateString() @IsOptional() generatedAt?: string;
}

// ─── Cancel ───────────────────────────────────────────────────────────────────

export class CancelEwayBillDto {
  @ApiProperty({ example: 'Duplicate bill' })
  @IsString() reason: string;
}

// ─── Filter ──────────────────────────────────────────────────────────────────

export class EwayBillFilterDto extends CursorPageDto {
  @ApiPropertyOptional({ enum: EwayBillStatus })
  @IsEnum(EwayBillStatus) @IsOptional() status?: EwayBillStatus;

  @ApiPropertyOptional() @IsUUID() @IsOptional() customerId?: string;

  @ApiPropertyOptional({ example: '2026-01-01' })
  @IsDateString() @IsOptional() fromDate?: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsDateString() @IsOptional() toDate?: string;

  @ApiPropertyOptional({ description: 'E-way bill number, document number or the other party contains (case-insensitive)' })
  @IsString() @IsOptional() @MaxLength(100) search?: string;
}

// ─── Through the GST portal (accounting roadmap 4.5b) ─────────────────────────

const EWB_CANCEL_REASONS = ['DUPLICATE', 'ORDER_CANCELLED', 'DATA_ENTRY_MISTAKE', 'OTHERS'] as const;
const EWB_VEHICLE_REASONS = ['BREAKDOWN', 'TRANSHIPMENT', 'OTHERS', 'FIRST_TIME'] as const;

export class PortalCancelEwayBillDto {
  @ApiProperty({ enum: EWB_CANCEL_REASONS })
  @IsIn(EWB_CANCEL_REASONS) reason: (typeof EWB_CANCEL_REASONS)[number];

  @ApiProperty({ example: 'Order cancelled by the customer' })
  @IsString() @IsNotEmpty() @MaxLength(100) remark: string;
}

export class UpdateEwayVehicleDto {
  @ApiPropertyOptional({ example: 'KA01AB1234', description: 'Needed by road' })
  @IsString() @IsOptional() @MaxLength(20) vehicleNumber?: string;

  @ApiProperty({ example: 'Hubballi', description: 'Where the vehicle changes' })
  @IsString() @IsNotEmpty() @MaxLength(50) fromPlace: string;

  @ApiProperty({ example: '29', description: 'GST state code where the vehicle changes' })
  @Matches(/^\d{2}$/, { message: 'fromStateCode is a two-digit GST state code' }) fromStateCode: string;

  @ApiProperty({ enum: EWB_VEHICLE_REASONS })
  @IsIn(EWB_VEHICLE_REASONS) reason: (typeof EWB_VEHICLE_REASONS)[number];

  @ApiProperty({ example: 'Vehicle broke down' })
  @IsString() @IsNotEmpty() @MaxLength(50) remark: string;

  @ApiPropertyOptional({ enum: EwayTransportMode })
  @IsEnum(EwayTransportMode) @IsOptional() transportMode?: EwayTransportMode;

  @ApiPropertyOptional({ description: 'Needed by rail, air or ship' })
  @IsString() @IsOptional() @MaxLength(15) transDocNumber?: string;

  @ApiPropertyOptional()
  @IsDateString() @IsOptional() transDocDate?: string;
}

const EWB_EXTENSION_REASONS = ['NATURAL_CALAMITY', 'LAW_AND_ORDER', 'TRANSHIPMENT', 'ACCIDENT', 'OTHERS'] as const;
const EWB_TRANSIT_TYPES = ['ROAD', 'WAREHOUSE', 'OTHERS'] as const;

export class ExtendEwayBillDto {
  @ApiProperty({ example: 120, description: 'Kilometres still to go' })
  @IsInt() @Min(1) @Max(4000) remainingDistance: number;

  @ApiProperty({ example: 'Hubballi', description: 'Where the goods are now' })
  @IsString() @IsNotEmpty() @MaxLength(50) fromPlace: string;

  @ApiProperty({ example: '29' })
  @Matches(/^\d{2}$/, { message: 'fromStateCode is a two-digit GST state code' }) fromStateCode: string;

  @ApiProperty({ example: '580020' })
  @Matches(/^[1-9]\d{5}$/, { message: 'fromPincode is a six-digit PIN code' }) fromPincode: string;

  @ApiProperty({ enum: EWB_EXTENSION_REASONS })
  @IsIn(EWB_EXTENSION_REASONS) reason: (typeof EWB_EXTENSION_REASONS)[number];

  @ApiProperty({ example: 'Road closed by floods' })
  @IsString() @IsNotEmpty() @MaxLength(50) remark: string;

  @ApiProperty({ enum: ['IN_MOVEMENT', 'IN_TRANSIT'] })
  @IsIn(['IN_MOVEMENT', 'IN_TRANSIT']) consignmentStatus: 'IN_MOVEMENT' | 'IN_TRANSIT';

  @ApiPropertyOptional({ enum: EWB_TRANSIT_TYPES, description: 'In transit: where the goods are held' })
  @IsIn(EWB_TRANSIT_TYPES) @IsOptional() transitType?: (typeof EWB_TRANSIT_TYPES)[number];

  @ApiPropertyOptional({ example: 'KA01AB1234', description: 'Moving by road' })
  @IsString() @IsOptional() @MaxLength(20) vehicleNumber?: string;

  @ApiPropertyOptional({ enum: EwayTransportMode })
  @IsEnum(EwayTransportMode) @IsOptional() transportMode?: EwayTransportMode;

  @ApiPropertyOptional({ description: 'Moving by rail, air or ship' })
  @IsString() @IsOptional() @MaxLength(15) transDocNumber?: string;

  @ApiPropertyOptional()
  @IsDateString() @IsOptional() transDocDate?: string;
}

export class UpdateEwayTransporterDto {
  @ApiProperty({ example: '29AAACW1234K1Z5', description: "The transporter's GSTIN or transporter ID" })
  @IsString() @IsNotEmpty() @MaxLength(15) transporterId: string;

  @ApiPropertyOptional({ example: 'Speedy Logistics' })
  @IsString() @IsOptional() @MaxLength(100) transporterName?: string;
}
