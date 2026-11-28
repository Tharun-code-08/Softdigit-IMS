import { Controller, HttpCode, Post, RawBodyRequest, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { SystemAccess } from '../../common/decorators/system-access.decorator';
import { readWebhookBody } from '../../common/mail/read-webhook-body';
import { MailInboundService } from './mail-inbound.service';

@ApiTags('webhooks')
@Controller('webhooks/ses')
export class MailInboundController {
  constructor(private readonly inbound: MailInboundService) {}

  // Amazon posts from many addresses and in bursts; the signature check is the gate here.
  @SkipThrottle()
  @Public()
  @SystemAccess('Amazon SES received mail: the message names a workspace address, not a company, so the owner is found across companies')
  @Post('inbound')
  @HttpCode(200)
  @ApiOperation({ summary: 'Mail received at workspace addresses, announced by Amazon SES through SNS (topic and signature verified)' })
  async handle(@Req() req: RawBodyRequest<Request>) {
    return this.inbound.handleWebhook(await readWebhookBody(req));
  }
}
