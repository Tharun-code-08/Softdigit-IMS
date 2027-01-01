import { Controller, Get, Param, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { Public } from '../../../common/decorators/public.decorator';
import { SystemAccess } from '../../../common/decorators/system-access.decorator';
import { CalendarFeedService } from './calendar-feed.service';

/** A calendar program cannot sign in: the secret in the address says whose calendar it is (#1176). */
@ApiTags('public')
@Controller('public/crm/calendar')
export class PublicCalendarController {
  constructor(private readonly feed: CalendarFeedService) {}

  @Public()
  @SystemAccess('A calendar program reads the meetings of one person; the secret address names them')
  @Get(':token')
  // Google and Outlook ask for many people from the same few addresses.
  @Throttle({ global: { limit: 300, ttl: 60_000 } })
  @ApiOperation({ summary: "A person's meetings as a calendar" })
  async read(@Param('token') token: string, @Res() res: Response) {
    const file = await this.feed.read(token);
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', 'inline; filename="meetings.ics"');
    res.setHeader('Cache-Control', 'private, no-store');
    res.status(200).send(file);
  }
}
