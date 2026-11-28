import { Controller, HttpCode, Post, RawBodyRequest, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { SystemAccess } from '../../common/decorators/system-access.decorator';
import { readWebhookBody } from '../../common/mail/read-webhook-body';
import { SesEventsService } from './ses-events.service';

@ApiTags('webhooks')
@Controller('webhooks/ses')
export class SesEventsController {
  constructor(private readonly events: SesEventsService) {}

  // Amazon posts from many addresses and in bursts; the signature check is the gate here.
  @SkipThrottle()
  @Public()
  @SystemAccess('Amazon SES delivery events: finds the sent document by the provider message id, across companies')
  @Post('events')
  @HttpCode(200)
  @ApiOperation({ summary: 'Amazon SES delivery events through SNS (topic and signature verified)' })
  async handle(@Req() req: RawBodyRequest<Request>) {
    return this.events.handle(await readWebhookBody(req));
  }
}
