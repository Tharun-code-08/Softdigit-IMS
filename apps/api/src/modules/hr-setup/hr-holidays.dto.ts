import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { HrHolidayKind } from '@prisma/client';
import { ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsEnum, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { IsCalendarDay } from '../../common/dto/is-calendar-day.decorator';
import { HrSetupAnswer, TidyText } from './hr-setup.dto';

const NAME = { message: 'Give the holiday a name.' };
const SHOPS = { message: 'Choose the shops from the list, each one once.' };
const REASON = { message: 'The reason can have at most 500 letters.' };

export class ListHrHolidaysDto {
  @ApiProperty({ type: 'integer', description: 'Last year, this year or next year', example: 2026 })
  @IsInt()
  year!: number;
}

export class RemoveHrHolidayDto {
  @ApiPropertyOptional({ maxLength: 500, description: 'Needed when the day is before today: the paid days change' })
  @TidyText()
  @IsOptional()
  @IsString(REASON)
  @MaxLength(500, REASON)
  reason?: string;
}

/** Every field but the reason must be sent. */
export class SaveHrHolidayDto extends RemoveHrHolidayDto {
  @ApiProperty({ format: 'date', description: 'In last year, this year or next year', example: '2027-01-15' })
  @IsCalendarDay({ message: 'Use a day like 2027-01-15.' })
  date!: string;

  @ApiProperty({ maxLength: 100, example: 'Pongal' })
  @TidyText()
  @IsString(NAME)
  @IsNotEmpty(NAME)
  @MaxLength(100, { message: 'The name can have at most 100 letters.' })
  name!: string;

  @ApiProperty({ enum: HrHolidayKind, enumName: 'HrHolidayKind' })
  @IsEnum(HrHolidayKind, { message: 'Choose NATIONAL or FESTIVAL.' })
  kind!: HrHolidayKind;

  @ApiProperty({ description: 'For every shop, also one that opens later' })
  @IsBoolean({ message: 'Say true or false.' })
  allShops!: boolean;

  @ApiProperty({ type: [String], format: 'uuid', description: 'Empty when allShops is true, otherwise at least one' })
  @IsArray(SHOPS)
  @ArrayMaxSize(1000, SHOPS)
  @ArrayUnique(SHOPS)
  @IsUUID(undefined, { each: true, ...SHOPS })
  shopIds!: string[];
}

class HolidayShopDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Main shop' })
  name!: string;
}

export class HrHolidayDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'date', example: '2027-01-15' })
  date!: string;

  @ApiProperty({ example: 'Pongal' })
  name!: string;

  @ApiProperty({ enum: HrHolidayKind, enumName: 'HrHolidayKind' })
  kind!: HrHolidayKind;

  @ApiProperty()
  allShops!: boolean;

  @ApiProperty({ type: [HolidayShopDto], description: 'By name; empty when allShops is true' })
  shops!: HolidayShopDto[];

  @ApiProperty({ description: "Before today in the company's time zone: a change needs a reason" })
  past!: boolean;
}

class AllowedHolidaysDto {
  @ApiProperty({ type: 'integer', example: 4 })
  national!: number;

  @ApiProperty({ type: 'integer', example: 5 })
  festival!: number;
}

class ShopHolidaysDto extends HolidayShopDto {
  @ApiProperty({ type: 'integer', description: 'Holidays for all shops included' })
  national!: number;

  @ApiProperty({ type: 'integer' })
  festival!: number;
}

export class HrHolidayYearDto {
  @ApiProperty({ type: 'integer', example: 2026 })
  year!: number;

  @ApiProperty({ type: AllowedHolidaysDto, description: 'The paid holidays a year has; a hint, nothing is refused for it' })
  allowed!: AllowedHolidaysDto;

  @ApiProperty({ type: [ShopHolidaysDto], description: 'How many holidays each active shop has in the year' })
  shops!: ShopHolidaysDto[];

  @ApiProperty({ type: [HrHolidayDto], description: 'By day' })
  holidays!: HrHolidayDto[];
}

export class HrHolidayYearAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: HrHolidayYearDto })
  data!: HrHolidayYearDto;
}

export class HrHolidayAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: HrHolidayDto })
  data!: HrHolidayDto;
}

class HolidayRemovedDto {
  @ApiProperty({ example: true })
  ok!: boolean;
}

export class HolidayRemovedAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: HolidayRemovedDto })
  data!: HolidayRemovedDto;
}
