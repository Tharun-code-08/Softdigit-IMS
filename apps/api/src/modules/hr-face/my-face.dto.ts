import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { HrSetupAnswer } from '../hr-setup/hr-setup.dto';
import { FACE_STATES, type CheckResult, type FaceState } from './face-rules';

export class MyFaceDto {
  @ApiProperty({ enum: FACE_STATES, description: 'ASK: no picture is registered yet, also after a yes. REFUSED: HR marks the days. WAITS_FOR_HR: registered and in use, HR has not confirmed it. AGAIN: HR asked for a new picture' })
  state!: FaceState;

  @ApiProperty({ format: 'date', description: 'From this day on the photos are compared', example: '2027-02-01' })
  from!: string;

  @ApiProperty({ description: 'True: a check-in with another face, or without a registered one, does not count until HR accepts it. False: it only gets a mark, and counts' })
  holds!: boolean;
}

export class FaceConsentDto {
  @ApiProperty({ description: 'False also takes an earlier yes back, and deletes the picture' })
  @IsBoolean({ message: 'Say true or false.' })
  agreed!: boolean;

  @ApiProperty({ maxLength: 40, description: 'The version of the text that was shown', example: '2027-01' })
  @IsString({ message: 'Send the version of the text.' })
  @IsNotEmpty({ message: 'Send the version of the text.' })
  @MaxLength(40, { message: 'Send the version of the text.' })
  notice!: string;
}

class PhoneCredentialsDto {
  @ApiProperty()
  accessKeyId!: string;

  @ApiProperty()
  secretAccessKey!: string;

  @ApiProperty()
  sessionToken!: string;

  @ApiProperty({ format: 'date-time' })
  expiresAt!: string;
}

export class FaceSessionDto {
  @ApiProperty({ format: 'uuid' })
  sessionId!: string;

  @ApiProperty({ example: 'ap-south-1' })
  region!: string;

  @ApiProperty({ type: PhoneCredentialsDto, description: 'For 15 minutes, and only to hold a face check' })
  credentials!: PhoneCredentialsDto;
}

export class FaceSessionResultDto {
  @ApiProperty({ enum: ['REGISTERED', 'NOT_LIVE', 'NOT_FINISHED'], description: 'NOT_LIVE: Amazon did not see a real person. NOT_FINISHED: the check was not held to its end, or is over' })
  result!: 'REGISTERED' | 'NOT_LIVE' | 'NOT_FINISHED';

  @ApiProperty({ type: MyFaceDto, nullable: true })
  face!: MyFaceDto | null;
}

export class FaceMatchDto {
  @ApiProperty({ enum: ['SAME', 'DIFFERENT', 'NO_FACE', 'NOT_CHECKED'], description: 'NOT_CHECKED: nobody can say now, or no picture is registered' })
  match!: CheckResult;
}

export class MyFaceAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: MyFaceDto, nullable: true, description: 'Null: the person is not asked' })
  data!: MyFaceDto | null;
}

export class FaceSessionAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: FaceSessionDto })
  data!: FaceSessionDto;
}

export class FaceSessionResultAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: FaceSessionResultDto })
  data!: FaceSessionResultDto;
}

export class FaceMatchAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: FaceMatchDto })
  data!: FaceMatchDto;
}
