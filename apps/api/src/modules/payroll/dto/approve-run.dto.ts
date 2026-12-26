import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsISO8601, IsOptional, IsString, Matches } from 'class-validator';

export class ApproveRunDto {
  @ApiProperty({ description: 'The net total the approver was shown, e.g. "6400.00"', example: '6400.00' })
  @IsString()
  @Matches(/^-?\d{1,12}(\.\d{1,2})?$/, { message: 'expectedNetTotal must be an amount such as 6400.00' })
  expectedNetTotal!: string;

  @ApiPropertyOptional({ description: 'The reviewedAt of the run that was shown. A run that was sent for review again since then is refused, also with the same total. Needed for a run of the new payroll' })
  @IsOptional()
  @IsISO8601()
  reviewedAt?: string;

  @ApiPropertyOptional({ description: 'The approver has read whose pay the books would show (books.mustKnow of the run). Without it such a run is refused with BOOKS_SHOW_PAY' })
  @IsOptional()
  @IsBoolean()
  knowsBooks?: boolean;
}
