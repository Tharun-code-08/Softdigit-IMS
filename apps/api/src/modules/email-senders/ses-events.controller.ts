import { Controller, HttpCode, PayloadTooLargeException, Post, RawBodyRequest, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { SystemAccess } from '../../common/decorators/system-access.decorator';
import { SesEventsService } from './ses-events.service';

const MAX_BODY_BYTES = 512 * 1024;

/**
 * The request body as text. Amazon SNS posts JSON with a text/plain content type, which the
 * JSON body parser leaves unread, so the stream is read here (up to MAX_BODY_BYTES).
 */
async function readBody(req: RawBodyRequest<Request>): Promise<unknown> {
  if (req.rawBody?.length) return req.rawBody.toString('utf8');
  if (typeof req.body === 'string' && req.body) return req.body;
  if (req.body && typeof req.body === 'object' && Object.keys(req.body as object).length) return req.body;
  if (req.readableEnded) return '';
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    size += buffer.length;
    if (size > MAX_BODY_BYTES) throw new PayloadTooLargeException();
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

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
    return this.events.handle(await readBody(req));
  }
}
