import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ShareClass, ShareEntryKind, ShareholderKind } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsBoolean, IsEmail, IsEnum, IsInt, IsISO8601, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

export class SaveShareTypeDto {
  @ApiProperty({ example: 'Equity shares' }) @IsString() @IsNotEmpty() @MaxLength(80) name!: string;
  @ApiPropertyOptional({ enum: ShareClass, default: ShareClass.EQUITY }) @IsOptional() @IsEnum(ShareClass) shareClass?: ShareClass;
  @ApiProperty({ example: 10, description: 'The nominal value of one share; fixed once shares of the class are in the register' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(999_999_999)
  faceValue!: number;
  @ApiPropertyOptional({ example: 100000, nullable: true, description: 'The most shares that may be in issue (authorised capital); none is not checked' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2_000_000_000)
  authorisedShares?: number | null;
  @ApiPropertyOptional({ description: 'An inactive class takes no new issues' }) @IsOptional() @IsBoolean() isActive?: boolean;
}

export class SaveShareholderDto {
  @ApiProperty({ example: 'Asha Raman' }) @IsString() @IsNotEmpty() @MaxLength(160) name!: string;
  @ApiPropertyOptional({ example: 'F-0001', description: 'The folio in the register of members; the next free one when not given' })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  folioNumber?: string;
  @ApiPropertyOptional({ enum: ShareholderKind, default: ShareholderKind.INDIVIDUAL }) @IsOptional() @IsEnum(ShareholderKind) kind?: ShareholderKind;
  @ApiPropertyOptional({ example: 'ABCPR1234K' }) @IsOptional() @IsString() @MaxLength(10) pan?: string;
  @ApiPropertyOptional() @IsOptional() @IsEmail() @MaxLength(200) email?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(30) phone?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) address?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) remarks?: string;
  @ApiPropertyOptional({ description: 'An inactive shareholder cannot be given shares' }) @IsOptional() @IsBoolean() isActive?: boolean;
}

export class RecordShareEntryDto {
  @ApiProperty({ enum: ShareEntryKind, description: 'ISSUE: new shares to a shareholder. TRANSFER: from one shareholder to another. BUYBACK: the company takes shares back.' })
  @IsEnum(ShareEntryKind)
  kind!: ShareEntryKind;
  @ApiProperty({ example: '2026-11-16', description: 'Today or earlier' }) @IsISO8601({ strict: true }) transferDate!: string;
  @ApiProperty() @IsUUID() shareTypeId!: string;
  @ApiPropertyOptional({ description: 'Who the shares leave (a transfer or a buy-back)' }) @IsOptional() @IsUUID() fromShareholderId?: string;
  @ApiPropertyOptional({ description: 'Who the shares go to (an issue or a transfer)' }) @IsOptional() @IsUUID() toShareholderId?: string;
  @ApiProperty({ example: 1000 }) @Type(() => Number) @IsInt() @Min(1) @Max(2_000_000_000) shares!: number;
  @ApiPropertyOptional({ example: 10, description: 'What each share went for; needed to post an issue to the books' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(999_999_999)
  pricePerShare?: number;
  @ApiPropertyOptional({ example: 'SC-0007' }) @IsOptional() @IsString() @MaxLength(60) certificateNumber?: string;
  @ApiPropertyOptional({ example: 1, description: 'The first distinctive number (with the last)' }) @IsOptional() @IsInt() @Min(1) @Max(2_000_000_000) distinctiveFrom?: number;
  @ApiPropertyOptional({ example: 1000, description: 'The last distinctive number (with the first)' }) @IsOptional() @IsInt() @Min(1) @Max(2_000_000_000) distinctiveTo?: number;
  @ApiPropertyOptional({
    description:
      'An issue only: the cash or bank account the money came into. Given, the issue is posted to the books (the money in, face value to Share Capital, anything above it to the premium account); the books must be active. Not given, only the register is written.',
  })
  @IsOptional()
  @IsUUID()
  accountId?: string;
  @ApiPropertyOptional({ description: 'An issue above face value posted to the books: the equity account its premium goes to' }) @IsOptional() @IsUUID() premiumAccountId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) remarks?: string;
}

export class ReverseShareEntryDto {
  @ApiProperty({ example: 'Entered against the wrong folio' }) @IsString() @IsNotEmpty() @MaxLength(500) reason!: string;
}

export class ShareLedgerQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() shareholderId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() shareTypeId?: string;
  @ApiPropertyOptional({ example: '2026-04-01' }) @IsOptional() @IsISO8601({ strict: true }) from?: string;
  @ApiPropertyOptional({ example: '2027-03-31' }) @IsOptional() @IsISO8601({ strict: true }) to?: string;
}

export class ShareBalanceQueryDto {
  @ApiPropertyOptional({ example: '2027-03-31', description: 'Holdings at the end of this day (default: after every entry)' }) @IsOptional() @IsISO8601({ strict: true }) asOf?: string;
}
