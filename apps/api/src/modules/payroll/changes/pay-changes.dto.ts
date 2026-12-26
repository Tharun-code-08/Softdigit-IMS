import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { HrPayChangeKind } from '@prisma/client';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { HrSetupAnswer, TidyText } from '../../hr-setup/hr-setup.dto';
import type { LineEffectKind } from './pay-effects';

const WHY_NOT = { message: 'Write why not.' };

export class ConfirmPayChangeDto {
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 64, description: '`seen` of the change as it was shown. Needed for pay' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  seen?: string | null;
}

export class RefusePayChangeDto {
  @ApiProperty({ maxLength: 500 })
  @TidyText()
  @IsString(WHY_NOT)
  @IsNotEmpty(WHY_NOT)
  @MaxLength(500, { message: 'The reason can have at most 500 letters.' })
  reason!: string;
}

class PayChangeLeftDto {
  @ApiProperty({ type: String, format: 'date', nullable: true, description: 'The last working day; null when nobody has entered it' })
  on!: string | null;
}

class PayChangeEmployeeDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Asha Rao' })
  name!: string;

  @ApiProperty({ example: 'EMP-00012' })
  employeeCode!: string;

  @ApiProperty({ type: PayChangeLeftDto, nullable: true, description: 'Null: works here' })
  left!: PayChangeLeftDto | null;
}

const EFFECTS: LineEffectKind[] = ['TAKEN_OUT', 'STAYS', 'CHANGES', 'COMES_BACK', 'END_LOST'];

/** Pay of the same part, or an account of the same way, that the request does not name. */
class OtherPayDto {
  @ApiProperty({ example: '₹25,000 a month' })
  pay!: string;

  @ApiProperty({ format: 'date' })
  from!: string;

  @ApiProperty({ type: String, format: 'date', nullable: true, description: 'Its last day after a yes, and of pay that is taken out or whose end is lost the one before it; null: none' })
  until!: string | null;

  @ApiProperty({ enum: EFFECTS, description: 'CHANGES: it gets another last day, or none. END_LOST: the new pay takes its place and goes past its last day. An account only STAYS' })
  effect!: LineEffectKind;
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

  @ApiProperty({ type: String, format: 'date', nullable: true, description: 'The last day of new pay or of an account, when another one is planned after it. Only while it waits' })
  until!: string | null;

  @ApiProperty({ type: [OtherPayDto], description: 'What a yes today does to other pay of the same part, and what of it stays after that day. Only while it waits' })
  others!: OtherPayDto[];

  @ApiProperty({ type: String, nullable: true, description: 'Goes back with the yes: when what it does is another thing by then, it is refused. Null for an account, and once it is refused' })
  seen!: string | null;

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
