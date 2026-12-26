import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

export class HidePayDto {
  @ApiProperty({ description: 'true: only the Owner sees this pay from now on. false: others see it again, also what was before' })
  @IsBoolean()
  hidden!: boolean;

  @ApiPropertyOptional({ maxLength: 500 })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || undefined : value))
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

/** A draft the person was taken out of. */
export class TakenOutOfDraftDto {
  @ApiProperty()
  runId!: string;

  @ApiProperty({ example: '2026-12' })
  period!: string;

  @ApiProperty({ description: 'How many lines typed by hand went with the payslip' })
  manualLines!: number;
}

export class HidePayResult {
  @ApiProperty()
  payHidden!: boolean;

  @ApiProperty({ type: [TakenOutOfDraftDto] })
  removedFromDrafts!: TakenOutOfDraftDto[];

  @ApiProperty({ description: 'An open invitation to the HR app was cancelled. The Owner can invite the person again' })
  invitationCancelled!: boolean;
}

export class PayInBooksDto {
  @ApiProperty({ description: 'An entry in the books holds the pay of this person, or can hold it' })
  inBooks!: boolean;
}
