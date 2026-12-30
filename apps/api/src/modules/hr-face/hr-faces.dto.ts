import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, IsUUID, MaxLength } from 'class-validator';
import { HrSetupAnswer } from '../hr-setup/hr-setup.dto';
import { FACE_STATES, type FaceState } from './face-rules';

export class FaceToConfirmDto {
  @ApiProperty({ format: 'uuid' })
  employeeId!: string;

  @ApiProperty({ example: 'Priya Raman' })
  name!: string;

  @ApiProperty({ example: 'EMP-00011' })
  employeeCode!: string;

  @ApiProperty({ format: 'date-time' })
  registeredAt!: string;
}

class FacePictureDto {
  @ApiProperty({ format: 'uuid', description: 'Send it back with a decision, so that it is about the picture that was looked at' })
  id!: string;

  @ApiProperty({ format: 'date-time' })
  registeredAt!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  confirmedAt!: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'Meena Iyer' })
  confirmedBy!: string | null;
}

export class FacePersonDto {
  @ApiProperty({ type: String, enum: FACE_STATES, nullable: true, description: 'Null: the person is not asked. HR marks the days, no check-in is needed, they are under 18, or the company does not compare' })
  state!: FaceState | null;

  @ApiProperty({ type: String, format: 'date', nullable: true, description: 'From which day the photos are compared' })
  from!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'When the person said yes or no last' })
  answeredAt!: string | null;

  @ApiProperty({ type: FacePictureDto, nullable: true })
  picture!: FacePictureDto | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'When HR confirmed an earlier picture of this person, which is gone' })
  confirmedBefore!: string | null;

  @ApiProperty({ description: 'The caller may open the picture, confirm it and ask for a new one' })
  mayDecide!: boolean;
}

export class OpenedFaceDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ description: 'The registered picture, a JPEG, as base64' })
  photo!: string;
}

export class ConfirmFaceDto {
  @ApiProperty({ format: 'uuid', description: 'The picture that was looked at' })
  @IsUUID(undefined, { message: 'Send the id of the picture.' })
  id!: string;
}

export class AskFaceAgainDto extends ConfirmFaceDto {
  @ApiProperty({ maxLength: 500, description: 'Stands in the change history' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'Write why.' })
  @IsNotEmpty({ message: 'Write why.' })
  @MaxLength(500, { message: 'Use at most 500 characters.' })
  reason!: string;
}

export class FacesToConfirmAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: [FaceToConfirmDto] })
  data!: FaceToConfirmDto[];
}

export class FacePersonAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: FacePersonDto })
  data!: FacePersonDto;
}

export class OpenedFaceAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: OpenedFaceDto })
  data!: OpenedFaceDto;
}
