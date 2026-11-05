import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsOptional, IsUUID, Min } from 'class-validator';

export class ApplyCreditNoteDto {
  @ApiProperty({ description: 'Invoice of the same customer and shop to settle with this credit' })
  @IsUUID()
  invoiceId!: string;

  @ApiPropertyOptional({ description: 'Amount to apply; defaults to the unapplied credit, capped at the invoice balance' })
  @IsOptional()
  @Type(() => Number)
  @Min(0.01)
  amount?: number;
}
