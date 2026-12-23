import { ApiProperty } from '@nestjs/swagger';
import { HrCheckInRule } from '@prisma/client';
import { IsEnum, IsInt, IsNumber, Max, Min, ValidateIf } from 'class-validator';
import { IsCalendarDay } from '../../common/dto/is-calendar-day.decorator';
import { HrSetupAnswer } from './hr-setup.dto';

const filled = (_: unknown, value: unknown) => value !== null;
const LATITUDE = { message: 'The latitude must be a number from -90 to 90.' };
const LONGITUDE = { message: 'The longitude must be a number from -180 to 180.' };
const RADIUS = { message: 'The radius must be a whole number from 50 to 1000 metres.' };
const RULE = { message: 'Choose FLAG or REFUSE.' };

/** Every field must be sent; null empties one. */
export class SaveHrShopDto {
  @ApiProperty({ type: Number, nullable: true, minimum: -90, maximum: 90, description: 'With the longitude, or both null; at most 7 decimals', example: 13.0827 })
  @ValidateIf(filled)
  @IsNumber({}, LATITUDE)
  @Min(-90, LATITUDE)
  @Max(90, LATITUDE)
  latitude!: number | null;

  @ApiProperty({ type: Number, nullable: true, minimum: -180, maximum: 180, example: 80.2707 })
  @ValidateIf(filled)
  @IsNumber({}, LONGITUDE)
  @Min(-180, LONGITUDE)
  @Max(180, LONGITUDE)
  longitude!: number | null;

  @ApiProperty({ type: 'integer', minimum: 50, maximum: 1000, description: 'Metres around the location that count as in the shop; 100 to begin with', example: 100 })
  @IsInt(RADIUS)
  @Min(50, RADIUS)
  @Max(1000, RADIUS)
  radius!: number;

  @ApiProperty({ enum: HrCheckInRule, enumName: 'HrCheckInRule', description: 'A check-in outside the shop: let it through for HR to look at, or refuse it' })
  @IsEnum(HrCheckInRule, RULE)
  outside!: HrCheckInRule;

  @ApiProperty({ enum: HrCheckInRule, enumName: 'HrCheckInRule', description: 'A check-in without a location' })
  @IsEnum(HrCheckInRule, RULE)
  noLocation!: HrCheckInRule;

  @ApiProperty({ type: String, format: 'date', nullable: true, description: 'The first day of attendance; null: no attendance in this shop', example: '2027-01-01' })
  @ValidateIf(filled)
  @IsCalendarDay({ message: 'Use a day like 2027-01-01.' })
  attendanceFrom!: string | null;
}

export class HrShopDto extends SaveHrShopDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Main shop' })
  name!: string;
}

export class HrShopAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: HrShopDto })
  data!: HrShopDto;
}

export class HrShopsAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: [HrShopDto] })
  data!: HrShopDto[];
}
