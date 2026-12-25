import { ApiProperty } from '@nestjs/swagger';
import { EmploymentType, HrLeavingKind } from '@prisma/client';
import { HrSetupAnswer } from '../hr-setup/hr-setup.dto';
import { RefDto } from './job.dto';
import type { JoinerLeaverLine, Step } from './joiners-leavers';

export class JoinerLeaverLineDto implements JoinerLeaverLine {
  @ApiProperty({ format: 'uuid' })
  employeeId!: string;

  @ApiProperty({ example: 'Asha Rao' })
  name!: string;

  @ApiProperty({ example: 'EMP-00012' })
  employeeCode!: string;

  @ApiProperty({ enum: ['JOINED', 'LEFT'] })
  step!: Step;

  @ApiProperty({ format: 'date', description: 'The joining day or the last day', example: '2026-12-01' })
  day!: string;

  @ApiProperty({ type: RefDto, nullable: true, description: 'On that day, as everything about the job here' })
  shop!: RefDto | null;

  @ApiProperty({ type: RefDto, nullable: true })
  department!: RefDto | null;

  @ApiProperty({ type: String, nullable: true, example: 'Cashier' })
  designation!: string | null;

  @ApiProperty({ enum: EmploymentType })
  employmentType!: EmploymentType;

  @ApiProperty({ enum: HrLeavingKind, nullable: true, description: 'How the job ended. Null for somebody who joined' })
  leaving!: HrLeavingKind | null;
}

export class JoinersLeaversAboutDto {
  @ApiProperty({ format: 'date', description: 'The last day in the report: today when a later one was asked for' })
  to!: string;

  @ApiProperty({ type: 'integer', description: 'People of the whole company without a joining day who work here or left in the period: the report cannot show when they joined' })
  noJoiningDay!: number;

  @ApiProperty({ type: 'integer', description: 'People of the whole company who left without a last day: the report cannot show when they left' })
  noLastDay!: number;
}

export class JoinersLeaversAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: [JoinerLeaverLineDto], description: 'The oldest day first, and by name' })
  data!: JoinerLeaverLineDto[];

  @ApiProperty({ type: JoinersLeaversAboutDto })
  meta!: JoinersLeaversAboutDto;
}
