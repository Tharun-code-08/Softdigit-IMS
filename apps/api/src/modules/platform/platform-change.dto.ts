import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

/** Why, and one id per dialog, for every platform-admin change (a repeat with the same id returns the first result). */
export class ReasonedChangeDto {
  @ApiProperty({ minLength: 3, maxLength: 500, description: 'Why; kept on the platform audit trail' })
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;

  @ApiProperty({ description: 'Made once when the dialog opens; a repeat returns the first result' })
  @IsUUID()
  requestId!: string;
}

export class FlagKillDto extends ReasonedChangeDto {
  @ApiProperty({ description: 'True turns the flag off for every tenant; false lifts that' })
  @IsBoolean()
  killed!: boolean;
}

/** A workflow feature flag set for one shop: on or off, with why (release 11). */
export class TenantFlagChangeDto extends ReasonedChangeDto {
  @ApiProperty({ description: 'True turns the flag on for this shop; false turns it off' })
  // The raw value, so "yes" or 1 is refused rather than converted to true.
  @Transform(({ obj }: { obj: Record<string, unknown> }) => obj.enabled)
  @IsBoolean()
  enabled!: boolean;
}
