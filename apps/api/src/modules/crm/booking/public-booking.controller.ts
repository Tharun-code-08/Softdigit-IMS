import { ArgumentsHost, Body, Catch, Controller, type ExceptionFilter, Get, HttpCode, HttpException, Param, Post, Query, Res, UseFilters } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { Public } from '../../../common/decorators/public.decorator';
import { SystemAccess } from '../../../common/decorators/system-access.decorator';
import { sendMessagePage } from '../forms/form-page';
import { sendBookingPage } from './booking-page';
import { PublicBookingService } from './public-booking.service';

/** A visitor gets a page that says what happened, not the program's error answer. */
@Catch(HttpException)
export class BookingPageFilter implements ExceptionFilter {
  catch(error: HttpException, host: ArgumentsHost) {
    const status = error.getStatus();
    const message = status === 404 ? 'This page is not open.' : status === 429 ? 'Too many tries in a short time. Please wait and try again.' : 'This page cannot take bookings at the moment. Please try again later.';
    sendMessagePage(host.switchToHttp().getResponse<Response>(), status, 'en', 'Sorry', message);
  }
}

/** Where a customer picks a free time (#1176). No sign-in; protected like the lead forms. */
@ApiTags('public')
@Controller('public/crm/book')
@UseFilters(BookingPageFilter)
export class PublicBookingController {
  constructor(private readonly booking: PublicBookingService) {}

  @Public()
  @SystemAccess('A booking page for a visitor who is not signed in; the page names its company')
  @Get(':key')
  @Throttle({ global: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'The free times of a booking page' })
  async page(@Param('key') key: string, @Query() query: Record<string, unknown>, @Res() res: Response) {
    sendBookingPage(res, await this.booking.page(key, query));
  }

  @Public()
  @SystemAccess('A visitor books a time; kept for the company the page names')
  @Post(':key')
  @HttpCode(200)
  @Throttle({ global: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'A visitor books a time' })
  async book(@Param('key') key: string, @Body() body: Record<string, unknown>, @Res() res: Response) {
    const done = await this.booking.book(key, body ?? {});
    if ('view' in done) sendBookingPage(res, done.view);
    else sendMessagePage(res, 200, 'en', done.booked.title, done.booked.text);
  }
}
