import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { HrRequestKind } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsIn, IsOptional, IsString, IsUUID, MaxLength, ValidateIf, ValidateNested } from 'class-validator';
import { HrSetupAnswer, TidyText } from '../hr-setup/hr-setup.dto';
import { sent } from './leave-fields';
import { SeenDaysDto } from './team.dto';

const REQUESTS = { message: 'Choose 1 to 200 requests, each one once.' };
const COMMENT = { message: 'The comment can have at most 500 letters.' };

class RequestToDecideDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID(undefined, REQUESTS)
  id!: string;

  @ApiPropertyOptional({ type: SeenDaysDto, description: 'Needed to approve leave and permission: what the page showed' })
  @ValidateIf(sent)
  @Type(() => SeenDaysDto)
  @ValidateNested()
  seen?: SeenDaysDto;
}

export class DecideManyDto {
  @ApiProperty({ type: [RequestToDecideDto], minItems: 1, maxItems: 200 })
  @Type(() => RequestToDecideDto)
  @IsArray(REQUESTS)
  @ArrayMinSize(1, REQUESTS)
  @ArrayMaxSize(200, REQUESTS)
  @ArrayUnique(({ id }: RequestToDecideDto) => id?.toLowerCase?.(), REQUESTS)
  @ValidateNested({ each: true })
  requests!: RequestToDecideDto[];

  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] })
  @IsIn(['APPROVED', 'REJECTED'], { message: 'Choose APPROVED or REJECTED.' })
  decision!: 'APPROVED' | 'REJECTED';

  @ApiPropertyOptional({ maxLength: 500, description: 'Needed to reject. The person reads it' })
  @TidyText()
  @IsOptional()
  @IsString(COMMENT)
  @MaxLength(500, COMMENT)
  comment?: string;
}

export class DecidedLineDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, enum: HrRequestKind, nullable: true, description: 'Null for one that was not found' })
  kind!: HrRequestKind | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  employeeId!: string | null;

  @ApiProperty({ description: 'Empty for one that was not found' })
  name!: string;

  @ApiProperty()
  ok!: boolean;

  @ApiProperty({ type: String, nullable: true, description: 'For leave and permission: REQUEST_NOT_FOUND, OWN_RECORD, OWNER_ONLY, ALREADY_DECIDED, COUNT_CHANGED, NOT_ENOUGH_LEAVE, NOT_WORKING_THEN, OVERLAPS, NOTHING_TO_COUNT, HAS_CLOSED_DAYS, NO_SHIFT_THEN, OUTSIDE_SHIFT. For a correction null' })
  code!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'Why not, as a sentence' })
  problem!: string | null;

  @ApiProperty({ type: 'object', additionalProperties: true, nullable: true, description: 'ALREADY_DECIDED: status, by, at, inPlaceOf. COUNT_CHANGED: count' })
  details!: object | null;
}

export class DecidedManyDto {
  @ApiProperty({ type: 'integer' })
  done!: number;

  @ApiProperty({ type: [DecidedLineDto], description: 'One for each request, in the order sent' })
  results!: DecidedLineDto[];
}

export class DecidedManyAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: DecidedManyDto })
  data!: DecidedManyDto;
}
