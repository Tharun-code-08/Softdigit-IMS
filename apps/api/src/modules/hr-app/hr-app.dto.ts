import { ApiProperty } from '@nestjs/swagger';
import { RoleName, StaffPhoneState } from '@prisma/client';
import { MyFaceDto } from '../hr-face/my-face.dto';

/** What the HR app needs when it starts. Never pay, bank data, or anything about another person but the name of the contact person for HR. */

class StartAppDto {
  @ApiProperty({ type: String, nullable: true, description: 'The oldest version that is still served; null when every version is', example: '1.0.0' })
  minVersion!: string | null;
}

class StartPersonDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Priya Raman' })
  name!: string;

  @ApiProperty({ type: String, nullable: true, description: 'The proven mobile number, all but the last four digits hidden', example: '+91 ••••• •4321' })
  phone!: string | null;

  @ApiProperty({ enum: RoleName, enumName: 'RoleName', description: 'The role in the active company' })
  role!: RoleName;
}

class StartCompanyDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Rao Stores' })
  name!: string;

  @ApiProperty({ example: 'Asia/Kolkata' })
  timeZone!: string;
}

class StartAccessDto {
  @ApiProperty({ enum: ['OPEN', 'ENDED'], description: 'ENDED: the last day is over. The app shows nothing of this company any more and only sends what waits on the phone' })
  state!: 'OPEN' | 'ENDED';

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'With ENDED: check-ins and photos are taken until this moment' })
  sendUntil!: string | null;
}

class StartCompanyChoiceDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Rao Stores' })
  name!: string;

  @ApiProperty({ description: 'The company this sign-in works in now' })
  active!: boolean;
}

class StartInvitationDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Meera Textiles' })
  companyName!: string;

  @ApiProperty({ format: 'date-time' })
  expiresAt!: string;
}

class StartShopDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Main shop' })
  name!: string;
}

class StartEmployeeDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'EMP-00011' })
  code!: string;

  @ApiProperty({ example: 'Priya Raman' })
  name!: string;

  @ApiProperty({ type: String, nullable: true, example: 'Cashier' })
  designation!: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'Sales' })
  department!: string | null;

  @ApiProperty({ type: StartShopDto, nullable: true })
  shop!: StartShopDto | null;

  @ApiProperty({ type: String, format: 'date', nullable: true, example: '2026-01-05' })
  joiningDate!: string | null;

  @ApiProperty({ type: 'integer', description: 'How many working employees report to this person' })
  leads!: number;
}

class StartPhoneDto {
  @ApiProperty({ enum: StaffPhoneState, enumName: 'StaffPhoneState', description: 'WAITING: everything works, but nobody has approved this phone yet' })
  state!: StaffPhoneState;
}

class StartHrContactDto {
  @ApiProperty({ example: 'Meena Iyer' })
  name!: string;
}

export class StartNoticeDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'integer', example: 2 })
  version!: number;

  @ApiProperty({ description: 'The person has to answer this version before the next check-in' })
  mustAnswer!: boolean;

  @ApiProperty({ type: Boolean, nullable: true, description: 'Null: this version has no answer yet. False: the person does not agree' })
  agreed!: boolean | null;
}

class StartPartsDto {
  @ApiProperty()
  attendance!: boolean;

  @ApiProperty()
  leave!: boolean;

  @ApiProperty()
  permission!: boolean;

  @ApiProperty()
  payslips!: boolean;

  @ApiProperty({ description: 'Where their people are today, GET /hr/team/today: for whoever leads somebody, and for an Owner' })
  team!: boolean;

  @ApiProperty({ description: 'The list of notices, GET /hr/me/notices' })
  messages!: boolean;

  @ApiProperty({ description: 'New notices reach the phone while the app is closed, once it has sent PUT /hr/me/push-token' })
  push!: boolean;
}

class StartApprovalsDto {
  @ApiProperty({ enum: ['LEAVE', 'PERMISSION', 'CORRECTION'], isArray: true, description: 'Without the kinds that managers do not decide in this company' })
  kinds!: ('LEAVE' | 'PERMISSION' | 'CORRECTION')[];

  @ApiProperty({ type: 'integer', description: 'How many requests wait for this person' })
  waiting!: number;
}

export class HrAppStartDto {
  @ApiProperty({ format: 'date-time' })
  serverTime!: string;

  @ApiProperty({ type: StartAppDto })
  app!: StartAppDto;

  @ApiProperty({ type: StartPersonDto })
  person!: StartPersonDto;

  @ApiProperty({ type: StartCompanyDto })
  company!: StartCompanyDto;

  @ApiProperty({ type: StartAccessDto })
  access!: StartAccessDto;

  @ApiProperty({ type: [StartCompanyChoiceDto], description: 'Every company the person works in' })
  companies!: StartCompanyChoiceDto[];

  @ApiProperty({ type: [StartInvitationDto], description: "Other companies that invited the person's own number" })
  invitations!: StartInvitationDto[];

  @ApiProperty({ type: StartEmployeeDto, nullable: true, description: 'Null for a login that is no employee of this company' })
  employee!: StartEmployeeDto | null;

  @ApiProperty({ type: StartPhoneDto, nullable: true, description: 'Null for a login that is no employee of this company' })
  phone!: StartPhoneDto | null;

  @ApiProperty({ type: StartHrContactDto, nullable: true, description: 'Who stands for HR; null while the company has no HR settings' })
  hrContact!: StartHrContactDto | null;

  @ApiProperty({ type: StartPartsDto, description: 'Which parts the app shows' })
  parts!: StartPartsDto;

  @ApiProperty({ type: StartApprovalsDto, nullable: true, description: 'The requests of others, GET /hr/team/requests. Null for somebody who leads nobody and is no Owner, and while leave is off' })
  approvals!: StartApprovalsDto | null;

  @ApiProperty({ type: StartNoticeDto, nullable: true, description: 'The privacy notice in force, without its text. Null: there is none, or it is not switched on' })
  notice!: StartNoticeDto | null;

  @ApiProperty({ type: MyFaceDto, nullable: true, description: 'How the person stands with the face check. Null: they are not asked' })
  face!: MyFaceDto | null;
}

/** The answer as it is sent, inside the usual envelope. */
export class HrAppStartAnswerDto {
  @ApiProperty({ example: true })
  success!: boolean;

  @ApiProperty({ type: HrAppStartDto })
  data!: HrAppStartDto;
}
