import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { HrNoticeLanguage } from '@prisma/client';
import { IsEnum, IsIn, IsOptional, IsUUID } from 'class-validator';
import { HrSetupAnswer } from '../hr-setup/hr-setup.dto';
import { BANK_ANSWERS, NOTICE_ANSWERS, type BankAnswer, type NoticeAnswer } from './hr-notice.dto';

export class AnswerNoticeDto {
  @ApiProperty({ format: 'uuid', description: 'Made once for each answer: the same one sent again is kept once' })
  @IsUUID(undefined, { message: 'Send a UUID.' })
  key!: string;

  @ApiProperty({ format: 'uuid', description: 'The version that was read' })
  @IsUUID(undefined, { message: 'Send the id of the notice.' })
  noticeId!: string;

  @ApiProperty({ enum: HrNoticeLanguage, enumName: 'HrNoticeLanguage', description: 'The language that was read' })
  @IsEnum(HrNoticeLanguage, { message: 'Send EN or TA.' })
  language!: HrNoticeLanguage;

  @ApiPropertyOptional({ enum: NOTICE_ANSWERS, description: 'At least one of answer and bank' })
  @IsOptional()
  @IsIn(NOTICE_ANSWERS, { message: 'Send READ or NOT_AGREED.' })
  answer?: NoticeAnswer;

  @ApiPropertyOptional({ enum: BANK_ANSWERS, description: 'NO also takes an earlier yes back' })
  @IsOptional()
  @IsIn(BANK_ANSWERS, { message: 'Send YES or NO.' })
  bank?: BankAnswer;
}

class NoticeContactDto {
  @ApiProperty({ example: 'Meena Raman' })
  name!: string;

  @ApiProperty({ example: '+91 90000 00161' })
  reach!: string;
}

class NoticeInLanguageDto {
  @ApiProperty({ enum: HrNoticeLanguage, enumName: 'HrNoticeLanguage' })
  language!: HrNoticeLanguage;

  @ApiProperty({ description: 'Plain text. A line that starts with "# " is a heading' })
  text!: string;

  @ApiProperty({ type: String, nullable: true, description: 'Null: the app does not ask about the bank account' })
  bankText!: string | null;
}

class MyAnswerDto {
  @ApiProperty({ enum: NOTICE_ANSWERS })
  value!: NoticeAnswer;

  @ApiProperty({ format: 'date' })
  at!: string;
}

class MyBankAnswerDto {
  @ApiProperty({ enum: BANK_ANSWERS })
  value!: BankAnswer;

  @ApiProperty({ format: 'date' })
  at!: string;
}

export class MyNoticeDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'integer' })
  version!: number;

  @ApiProperty({ format: 'date', description: 'The first day of this version' })
  from!: string;

  @ApiProperty({ description: 'The person has answered an older version: the notice has changed' })
  changed!: boolean;

  @ApiProperty({ description: 'The company that asks for the data', example: 'Rao Stores' })
  company!: string;

  @ApiProperty({ type: NoticeContactDto })
  contact!: NoticeContactDto;

  @ApiProperty({ type: [NoticeInLanguageDto], description: 'English first' })
  texts!: NoticeInLanguageDto[];

  @ApiProperty({ type: MyAnswerDto, nullable: true, description: 'Null: this version has no answer yet' })
  answer!: MyAnswerDto | null;

  @ApiProperty({ type: MyBankAnswerDto, nullable: true })
  bank!: MyBankAnswerDto | null;
}

export class MyNoticeAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: MyNoticeDto, nullable: true, description: 'Null: no notice is in force' })
  data!: MyNoticeDto | null;
}
