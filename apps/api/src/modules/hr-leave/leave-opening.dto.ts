import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { Allow, ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsNumber, IsObject, ValidateIf, ValidateNested } from 'class-validator';
import { ImportRowDto } from '../employee-import/employee-import.dto';
import { HrSetupAnswer } from '../hr-setup/hr-setup.dto';
import { IsId, LOAD_AGAIN } from './leave-fields';

const TYPES = { message: 'Choose a leave type from the list.' };

class OpeningDaysDto {
  @ApiProperty({ format: 'uuid' })
  @IsId(TYPES)
  typeId!: string;

  @ApiProperty({ type: Number, minimum: 0, maximum: 365, description: 'What is left at the start of the first day of leave, before the days given on that day. At most two decimals', example: 7.5 })
  // Looked at where the refusal can name the type.
  @Allow()
  days!: unknown;

  @ApiProperty({ type: Number, nullable: true, description: 'The number that the page showed; null: none was entered' })
  @ValidateIf((_, value: unknown) => value !== null)
  @IsNumber({}, LOAD_AGAIN)
  was!: number | null;
}

export class SetOpeningDto {
  @ApiProperty({ type: [OpeningDaysDto], minItems: 1, maxItems: 100, description: 'Each type once. A type that is left out stays as it is' })
  @IsArray(TYPES)
  @ArrayMinSize(1, TYPES)
  @ArrayMaxSize(100, TYPES)
  @ArrayUnique((one: { typeId?: unknown } | null) => one?.typeId, TYPES)
  // ValidateNested alone lets an empty list pass.
  @IsObject({ each: true, ...TYPES })
  @ValidateNested({ each: true, ...TYPES })
  @Type(() => OpeningDaysDto)
  days!: OpeningDaysDto[];
}

export class CheckedOpeningDto {
  @ApiProperty({ description: 'Goes back with the save' })
  checked!: string;

  @ApiProperty({ type: 'integer', example: 50 })
  people!: number;

  @ApiProperty({ type: 'integer', example: 3 })
  errors!: number;

  @ApiProperty({ type: 'integer', example: 2 })
  warnings!: number;

  @ApiProperty({ type: [ImportRowDto], description: 'Every row with somebody in it, in the order of the file' })
  rows!: ImportRowDto[];
}

export class CheckedOpeningAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: CheckedOpeningDto })
  data!: CheckedOpeningDto;
}

export class SavedOpeningDto {
  @ApiProperty({ type: 'integer', example: 50 })
  people!: number;

  @ApiProperty({ type: 'integer', description: 'How many of them had no number before, or another one', example: 12 })
  changed!: number;
}

export class SavedOpeningAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: SavedOpeningDto })
  data!: SavedOpeningDto;
}
