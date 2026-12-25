import { ApiProperty } from '@nestjs/swagger';
import { HrSetupAnswer } from '../hr-setup/hr-setup.dto';

export class LeaveAvailableDto {
  @ApiProperty({ description: 'Whether leave is switched on for the company' })
  available!: boolean;

  @ApiProperty({ type: String, format: 'date', nullable: true, description: 'The first day of leave; null: not set yet, or not switched on', example: '2027-01-01' })
  from!: string | null;

  @ApiProperty({ type: 'integer', minimum: 1, maximum: 12, description: 'The month with which the leave year starts' })
  yearStart!: number;
}

export class LeaveAvailableAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: LeaveAvailableDto })
  data!: LeaveAvailableDto;
}
