import { ApiProperty } from '@nestjs/swagger';
import { HrSetupAnswer } from '../hr-setup/hr-setup.dto';

export const SETUP_GROUPS = ['PEOPLE', 'ATTENDANCE', 'LEAVE'] as const;
export type SetupGroup = (typeof SETUP_GROUPS)[number];
export const SETUP_STATES = ['DONE', 'MISSING', 'LOOK'] as const;
export type SetupState = (typeof SETUP_STATES)[number];

export class SetupLineDto {
  @ApiProperty({ example: 'joiningDay' })
  key!: string;
  @ApiProperty({ enum: SETUP_GROUPS, description: 'ATTENDANCE and LEAVE only while they are switched on for the company.' })
  group!: SetupGroup;
  @ApiProperty({ enum: SETUP_STATES, description: 'MISSING: needed before the part starts. LOOK: worth a look, but it stops nothing.' })
  state!: SetupState;
  @ApiProperty({ description: 'How many people, shops or shifts the line is about.' })
  count!: number;
  @ApiProperty({ example: 'Asha Rao and Bala Kumar have no joining day.' })
  text!: string;
  @ApiProperty({ example: '/hr/employees', description: 'The page of the website where it is entered.' })
  to!: string;
}
export class SetupListAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: [SetupLineDto] })
  data!: SetupLineDto[];
}
