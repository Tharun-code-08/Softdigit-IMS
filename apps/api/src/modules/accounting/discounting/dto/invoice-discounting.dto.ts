import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsISO8601, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

export class SaveInvoiceDiscountingDto {
  @ApiProperty({ description: 'The shop whose invoices are pledged' }) @IsUUID() shopId!: string;
  @ApiProperty({ example: 'HDFC Bank, Anna Nagar branch' }) @IsString() @IsNotEmpty() @MaxLength(160) financier!: string;
  @ApiPropertyOptional({ example: 'BD/2026/0417', description: "The financier's loan or bill reference" }) @IsOptional() @IsString() @MaxLength(80) reference?: string;
  @ApiProperty({ example: '2026-11-16', description: 'The day the advance is received; today or earlier to disburse' }) @IsISO8601({ strict: true }) discountDate!: string;
  @ApiProperty({ example: '2027-02-14', description: 'When the advance is to be repaid' }) @IsISO8601({ strict: true }) dueDate!: string;

  @ApiProperty({ type: [String], description: 'Open sales invoices of the shop, in the base currency, not pledged elsewhere' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  invoiceIds!: string[];

  @ApiProperty({ example: 200000, description: 'The advance: at most what the invoices have outstanding' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(999_999_999_999)
  loanAmount!: number;

  @ApiPropertyOptional({ example: 3500, default: 0, description: 'Discount, interest and fees kept back from the advance' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(999_999_999_999)
  charges?: number;

  @ApiProperty({ description: 'The bank account the advance comes into' }) @IsUUID() bankAccountId!: string;
  @ApiProperty({ description: 'The liability account the advance is owed on (for example Secured Loans)' }) @IsUUID() loanAccountId!: string;
  @ApiPropertyOptional({ description: 'The expense account for the charges (default Bank Charges)' }) @IsOptional() @IsUUID() chargesAccountId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) remarks?: string;
}

export class SettleInvoiceDiscountingDto {
  @ApiProperty({ example: '2027-02-14', description: 'The day the advance was repaid: not before it was received, not after today' }) @IsISO8601({ strict: true }) settledDate!: string;
  @ApiProperty({ description: 'The bank account it was repaid from' }) @IsUUID() accountId!: string;
  @ApiPropertyOptional({ example: 1250, description: 'Interest paid on repayment beyond the charges kept back' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(999_999_999_999)
  interest?: number;
  @ApiPropertyOptional({ description: 'The expense account for that interest (default Bank Charges)' }) @IsOptional() @IsUUID() interestAccountId?: string;
}

export class CancelInvoiceDiscountingDto {
  @ApiProperty({ example: 'Sanction withdrawn' }) @IsString() @IsNotEmpty() @MaxLength(500) reason!: string;
}

export class OpenInvoicesQueryDto {
  @ApiProperty() @IsUUID() shopId!: string;
}
