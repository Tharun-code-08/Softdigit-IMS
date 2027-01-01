import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import { PRIORITIES, type Priority } from '../setup/crm-setup.schema';
import { KINDS, type CareKind } from './care-kinds';
import { TICKET_KINDS, type TicketKind } from './tickets';

const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
export const COMPLAINT_STATES = ['OPEN', 'WORKING', 'SOLVED'] as const;
export type ComplaintState = (typeof COMPLAINT_STATES)[number];

export class CareRuleDto {
  @ApiProperty() @Transform(trimmed) @IsString() @IsNotEmpty() @MaxLength(80) name!: string;
  @ApiProperty() @IsUUID() shopId!: string;
  @ApiProperty({ enum: KINDS }) @IsIn(KINDS) kind!: CareKind;
  @ApiPropertyOptional({ description: 'Only for products of this category' }) @IsOptional() @Transform(trimmed) @IsString() @MaxLength(200) category?: string;
  @ApiProperty({ description: 'Days before the end of a warranty or subscription, or after a sale' }) @IsInt() @Min(0) @Max(1100) days!: number;
  @ApiPropertyOptional({ nullable: true, description: 'Without a message, staff get a task' }) @IsOptional() @ValidateIf((_, value) => value !== null) @IsUUID() templateId?: string | null;
  @ApiProperty() @IsBoolean() active!: boolean;
}

export class CareItemsDto {
  @ApiPropertyOptional({ enum: ['todo', 'all'] }) @IsOptional() @IsIn(['todo', 'all']) view?: 'todo' | 'all';
}

export class ItemDoneDto {
  @ApiPropertyOptional() @IsOptional() @Transform(trimmed) @IsString() @MaxLength(500) note?: string;
}

export class CustomerSearchDto {
  @ApiProperty() @Transform(trimmed) @IsString() @MinLength(2) @MaxLength(80) q!: string;
  @ApiProperty() @IsUUID() shopId!: string;
}

const KINDS_OF_TICKETS = Object.keys(TICKET_KINDS) as TicketKind[];
export class ComplaintListDto {
  @ApiPropertyOptional({ description: 'Only those made from this chat' }) @IsOptional() @IsUUID() chatId?: string;
}

/** About a customer, or, with the service desk, about whoever writes in a chat or by email. */
export class ComplaintDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() customerId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() chatId?: string;
  @ApiPropertyOptional({ enum: KINDS_OF_TICKETS }) @IsOptional() @IsIn(KINDS_OF_TICKETS) kind?: TicketKind;
  @ApiPropertyOptional({ enum: PRIORITIES }) @IsOptional() @IsIn(PRIORITIES) priority?: Priority;
  @ApiProperty() @Transform(trimmed) @IsString() @IsNotEmpty() @MaxLength(2000) text!: string;
}

export class ComplaintChangeDto {
  @ApiPropertyOptional({ enum: COMPLAINT_STATES }) @IsOptional() @IsIn(COMPLAINT_STATES) state?: ComplaintState;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, value) => value !== null) @IsUUID() ownerId?: string | null;
  @ApiPropertyOptional({ enum: KINDS_OF_TICKETS }) @IsOptional() @IsIn(KINDS_OF_TICKETS) kind?: TicketKind;
  @ApiPropertyOptional({ enum: PRIORITIES }) @IsOptional() @IsIn(PRIORITIES) priority?: Priority;
  @ApiPropertyOptional() @IsOptional() @Transform(trimmed) @IsString() @MaxLength(2000) solution?: string;
}

export class ReferralDto {
  @ApiProperty({ nullable: true, description: 'The customer who sent them, or null to take it back' }) @ValidateIf((_, value) => value !== null) @IsUUID() customerId!: string | null;
}
