import { ApiProperty } from '@nestjs/swagger';
import { HrNotificationTopic } from '@prisma/client';
import { IsBoolean } from 'class-validator';
import { HrSetupAnswer } from '../hr-setup/hr-setup.dto';

export class NotificationChoicesDto {
  @ApiProperty({ enum: HrNotificationTopic, isArray: true, description: 'The switches that are on. All of them until the person changes one. An app leaves out what it does not know' })
  on!: HrNotificationTopic[];
}

export class NotificationChoicesAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: NotificationChoicesDto })
  data!: NotificationChoicesDto;
}

export class ChooseNotificationDto {
  @ApiProperty()
  @IsBoolean({ message: 'Say whether it is on.' })
  on!: boolean;
}
