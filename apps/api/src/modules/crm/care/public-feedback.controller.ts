import { Body, Controller, Get, HttpCode, Param, Post, Res, UseFilters } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { Public } from '../../../common/decorators/public.decorator';
import { SystemAccess } from '../../../common/decorators/system-access.decorator';
import { sendFeedbackPage, sendMessagePage } from '../forms/form-page';
import { FormPageFilter } from '../forms/public-forms.controller';
import { FeedbackService } from './feedback.service';

/** The page behind the link a customer gets after a sale. Opening it changes nothing: WhatsApp opens links by itself. */
@ApiTags('public')
@Controller('public/crm/feedback')
@UseFilters(FormPageFilter)
export class PublicFeedbackController {
  constructor(private readonly feedback: FeedbackService) {}

  @Public()
  @SystemAccess('A customer opens their own feedback link; its token names the company')
  @Get(':token')
  @Throttle({ global: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'The question to a customer after a sale' })
  async page(@Param('token') token: string, @Res() res: Response) {
    sendFeedbackPage(res, 200, await this.feedback.page(token));
  }

  @Public()
  @SystemAccess('A customer answers their own feedback link; kept for the company the token names')
  @Post(':token')
  @HttpCode(200)
  @Throttle({ global: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'The answer of a customer' })
  async submit(@Param('token') token: string, @Body() body: Record<string, unknown>, @Res() res: Response) {
    const done = await this.feedback.submit(token, body ?? {});
    if ('view' in done) sendFeedbackPage(res, 200, done.view);
    else sendMessagePage(res, 200, 'en', 'Thank you', `${done.shop} has got your answer.`);
  }
}
