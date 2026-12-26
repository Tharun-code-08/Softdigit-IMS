import { ApiProperty } from '@nestjs/swagger';
import { HrSetupAnswer } from '../hr-setup/hr-setup.dto';

/** The caller's own record. Numbers are hidden here already, so the whole ones never reach the phone. Never pay. */
export class MyProfileDto {
  @ApiProperty({ example: 'EMP-00011' })
  code!: string;

  @ApiProperty({ example: 'Priya Raman' })
  name!: string;

  @ApiProperty({ type: String, nullable: true, example: 'Cashier' })
  designation!: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'Main shop' })
  shop!: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'Sales' })
  department!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'The name of the person they report to' })
  manager!: string | null;

  @ApiProperty({ type: String, format: 'date', nullable: true, example: '2024-06-03' })
  joiningDate!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'The number that signs in; until there is one, the number that HR entered', example: '+91 ••••• •4321' })
  mobile!: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'pr•••@example.com' })
  email!: string | null;

  @ApiProperty({ type: String, nullable: true })
  address!: string | null;

  @ApiProperty({ type: String, nullable: true, example: '•••• 234F' })
  pan!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'The account of today', example: '•••• 9036' })
  bankAccount!: string | null;
}

export class MyProfileAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: MyProfileDto })
  data!: MyProfileDto;
}
