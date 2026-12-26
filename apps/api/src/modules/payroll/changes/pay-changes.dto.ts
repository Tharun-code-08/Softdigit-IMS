import { ApiProperty } from '@nestjs/swagger';
import { HrPayChangeKind } from '@prisma/client';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { HrSetupAnswer, TidyText } from '../../hr-setup/hr-setup.dto';

const WHY_NOT = { message: 'Write why not.' };

export class RefusePayChangeDto {
  @ApiProperty({ maxLength: 500 })
  @TidyText()
  @IsString(WHY_NOT)
  @IsNotEmpty(WHY_NOT)
  @MaxLength(500, { message: 'The reason can have at most 500 letters.' })
  reason!: string;
}

class PayChangeEmployeeDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Asha Rao' })
  name!: string;

  @ApiProperty({ example: 'EMP-00012' })
  employeeCode!: string;
}

class RefusedDto {
  @ApiProperty({ example: 'Suganya Raj' })
  by!: string;

  @ApiProperty({ format: 'date-time' })
  at!: string;

  @ApiProperty()
  reason!: string;
}

/** A change that waits for the Owner, or that the Owner refused. */
export class PayChangeDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: HrPayChangeKind })
  kind!: HrPayChangeKind;

  @ApiProperty({ type: PayChangeEmployeeDto })
  employee!: PayChangeEmployeeDto;

  @ApiProperty({ type: String, nullable: true, description: 'The pay part; null for an account and a UPI ID', example: 'Basic pay' })
  part!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'What holds on that day without the change, and when pay ends that pay; null when it is refused, but for pay that ends', example: '₹18,000 a month' })
  now!: string | null;

  @ApiProperty({ description: 'What was asked for. An account number and a UPI ID are not kept once it is refused', example: '₹20,000 a month' })
  next!: string;

  @ApiProperty({ format: 'date', description: 'The first day, and when pay ends the last one; of pay that is taken out as a mistake its own first day', example: '2027-01-01' })
  day!: string;

  @ApiProperty({ type: String, nullable: true })
  reason!: string | null;

  @ApiProperty({ description: 'Who asked', example: 'Meena Iyer' })
  by!: string;

  @ApiProperty({ format: 'date-time' })
  at!: string;

  @ApiProperty({ type: RefusedDto, nullable: true, description: 'Null: it waits' })
  refused!: RefusedDto | null;
}

export class PayChangesDto {
  @ApiProperty({ type: [PayChangeDto], description: 'Oldest first' })
  waiting!: PayChangeDto[];
}

export class PayChangesAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: PayChangesDto })
  data!: PayChangesDto;
}
