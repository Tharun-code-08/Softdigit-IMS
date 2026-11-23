import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsNumber, IsOptional, IsString, IsUUID, MaxLength, Min } from 'class-validator';

/** B4b: open a shift on a till with the cash float in its drawer. */
export class OpenPosShiftDto {
  @ApiPropertyOptional({ description: "Defaults to the user's shop" }) @IsOptional() @IsUUID() shopId?: string;
  @ApiPropertyOptional({ description: 'The till; omit for a shop selling without till profiles' }) @IsOptional() @IsUUID() posProfileId?: string;
  @ApiProperty({ description: 'Cash in the drawer at the start of the shift' }) @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) openingCash!: number;
}

/** B4b: close a shift with the cash counted in its drawer. */
export class ClosePosShiftDto {
  @ApiProperty({ description: 'Cash counted in the drawer at the close' }) @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) actualCash!: number;
  @ApiPropertyOptional({ description: 'Needed when the count differs from the expected cash' }) @IsOptional() @IsString() @MaxLength(300) varianceReason?: string;
}
