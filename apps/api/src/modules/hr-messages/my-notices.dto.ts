import { ApiProperty } from '@nestjs/swagger';
import { HrSetupAnswer } from '../hr-setup/hr-setup.dto';
import { NOTICE_KINDS, NOTICE_PLACES, type Notice, type NoticeKind } from './my-notices';

class NoticeTargetDto {
  @ApiProperty({ enum: NOTICE_PLACES })
  place!: Notice['target']['place'];

  @ApiProperty({ type: String, nullable: true, description: 'Of a CORRECTION, a LEAVE and a TEAM_REQUEST the request; of ATTENDANCE_DAY and NEW_CORRECTION the day, like 2026-12-09; else null' })
  id!: string | null;
}

export class MyNoticeDto {
  @ApiProperty({ description: 'Stays the same as long as the notice is shown' })
  id!: string;

  @ApiProperty({ enum: NOTICE_KINDS })
  kind!: NoticeKind;

  @ApiProperty({ example: 'Your check-in was rejected' })
  title!: string;

  @ApiProperty({ type: String, nullable: true, example: 'Wed 9 Dec. Open the day to see why' })
  about!: string | null;

  @ApiProperty({ format: 'date-time' })
  at!: string;

  @ApiProperty({ type: NoticeTargetDto })
  target!: NoticeTargetDto;

  @ApiProperty({ description: 'The person has not opened it yet' })
  isNew!: boolean;
}

export class MyNoticesAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: [MyNoticeDto], description: 'Of the last 30 days, newest first, at most 100' })
  data!: MyNoticeDto[];
}
