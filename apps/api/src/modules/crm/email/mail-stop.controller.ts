import { ArgumentsHost, Catch, Controller, type ExceptionFilter, Get, HttpCode, HttpException, Param, Post, Res, UseFilters } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { Public } from '../../../common/decorators/public.decorator';
import { SystemAccess } from '../../../common/decorators/system-access.decorator';
import { sendMessagePage, sendStopPage } from '../forms/form-page';
import { MailStopService } from './mail-stop.service';

@Catch(HttpException)
export class StopPageFilter implements ExceptionFilter {
  catch(error: HttpException, host: ArgumentsHost) {
    const status = error.getStatus();
    sendMessagePage(host.switchToHttp().getResponse<Response>(), status, 'en', 'Sorry', status === 404 ? 'This link is not complete. Please open it again from the email, or answer the email.' : 'This did not work. Please try again in a few minutes.');
  }
}

/** The stop link of an offer by email (#1175). Opening it changes nothing: mail programs open links by themselves. */
@ApiTags('public')
@Controller('public/crm/mail-stop')
@UseFilters(StopPageFilter)
export class PublicMailStopController {
  constructor(private readonly stops: MailStopService) {}

  @Public()
  @SystemAccess('Somebody opens the stop link of an email; its signed token names the address and with it the company')
  @Get(':token')
  @Throttle({ global: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'Asks whether the emails should stop' })
  async page(@Param('token') token: string, @Res() res: Response) {
    sendStopPage(res, await this.stops.company(token));
  }

  /** Also what a mail program posts when its own unsubscribe button is pressed (RFC 8058). */
  @Public()
  @SystemAccess('Somebody stops the offers to their own email address with the signed link')
  @Post(':token')
  @HttpCode(200)
  @Throttle({ global: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'Stops offers by email' })
  async stop(@Param('token') token: string, @Res() res: Response) {
    sendMessagePage(res, 200, 'en', 'Done', `You get no more offers from ${await this.stops.stop(token)} by email.`);
  }
}
