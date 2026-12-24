import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsInt, IsNotEmpty, IsString, MaxLength, Min, ValidateIf } from 'class-validator';
import { TidyText } from '../../hr-setup/hr-setup.dto';

const NAME = { message: 'Give the department a name.' };
const VERSION = { message: 'Reload the page and try again.' };
const sent = (_: unknown, value: unknown) => value !== undefined;

export class ChangeDepartmentDto {
  @ApiPropertyOptional({ maxLength: 100, example: 'Sales' })
  @TidyText()
  @ValidateIf(sent)
  @IsString(NAME)
  @IsNotEmpty(NAME)
  @MaxLength(100, { message: 'The name can have at most 100 letters.' })
  name?: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 20, description: 'Null or empty: no code', example: 'OPS' })
  @TidyText()
  @ValidateIf((_, value: unknown) => value !== undefined && value !== null)
  @IsString({ message: 'Type a short code.' })
  @MaxLength(20, { message: 'The code can have at most 20 letters.' })
  code?: string | null;

  @ApiPropertyOptional({ description: 'True: into the archive. False: out of it' })
  @ValidateIf(sent)
  @IsBoolean({ message: 'Say true or false.' })
  archived?: boolean;

  @ApiPropertyOptional({ type: 'integer', minimum: 1, description: 'The version the page was opened with. Without it nobody checks whether somebody else changed the department since' })
  @ValidateIf(sent)
  @IsInt(VERSION)
  @Min(1, VERSION)
  version?: number;
}
