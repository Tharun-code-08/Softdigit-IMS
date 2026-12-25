import { ApiProperty } from '@nestjs/swagger';
import { IsUUID, Matches } from 'class-validator';
import { HrSetupAnswer } from '../hr-setup/hr-setup.dto';

export class SaveImportDto {
  @ApiProperty({ description: 'From the check. It names the file and what the check said of it' })
  @Matches(/^[0-9a-f]{64}$/, { message: 'Check the file first.' })
  checked!: string;

  @ApiProperty({ format: 'uuid', description: 'Made once for each checked file, so sending it twice adds nobody twice' })
  @IsUUID(undefined, { message: 'Check the file first.' })
  key!: string;
}

class ImportProblemDto {
  @ApiProperty({ type: String, nullable: true, description: 'The header of the column; null for the whole file', example: 'Joining day' })
  column!: string | null;

  @ApiProperty({ example: 'BAD_DATE' })
  code!: string;

  @ApiProperty({ example: 'Type a date as day/month/year, such as 24/12/2026.' })
  text!: string;

  @ApiProperty({ enum: ['ERROR', 'WARNING'], description: 'A warning does not stop the save' })
  kind!: 'ERROR' | 'WARNING';
}

export class ImportRowDto {
  @ApiProperty({ type: 'integer', description: 'As Excel counts it. 1 is the header', example: 7 })
  row!: number;

  @ApiProperty({ type: String, nullable: true, example: 'Priya Raman' })
  name!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'As typed in the file', example: 'EMP-00042' })
  employeeCode!: string | null;

  @ApiProperty({ type: [ImportProblemDto] })
  problems!: ImportProblemDto[];
}

export class CheckedImportDto {
  @ApiProperty({ description: 'Goes back with the save' })
  checked!: string;

  @ApiProperty({ type: 'integer', example: 50 })
  people!: number;

  @ApiProperty({ type: 'integer', example: 3 })
  errors!: number;

  @ApiProperty({ type: 'integer', example: 2 })
  warnings!: number;

  @ApiProperty({ type: [String], description: 'Departments that the save would add', example: ['Packing'] })
  newDepartments!: string[];

  @ApiProperty({ type: [ImportRowDto], description: 'Every row with somebody in it, in the order of the file' })
  rows!: ImportRowDto[];
}

export class CheckedImportAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: CheckedImportDto })
  data!: CheckedImportDto;
}

export class SavedImportDto {
  @ApiProperty({ type: 'integer', example: 50 })
  people!: number;

  @ApiProperty({ type: 'integer', description: 'How many departments are new', example: 1 })
  departments!: number;

  @ApiProperty({ description: 'The employee number of the first row', example: 'EMP-00015' })
  firstCode!: string;

  @ApiProperty({ description: 'The employee number of the last row', example: 'EMP-00064' })
  lastCode!: string;
}

export class SavedImportAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: SavedImportDto })
  data!: SavedImportDto;
}
