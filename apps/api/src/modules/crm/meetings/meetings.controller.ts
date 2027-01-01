import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { CrmFeature, CrmFeatureGuard } from '../setup/crm-feature.guard';
import { CalendarFeedService } from './calendar-feed.service';
import { AddMeetingDto, ChangeMeetingDto, FinishMeetingDto, MeetingAboutDto, MeetingListDto } from './meetings.dto';
import { MeetingsService } from './meetings.service';

const uuid = new ParseUUIDPipe();

/** Meetings with customers (#1176). Who sees which is decided in `access/crm-access.ts`. */
@ApiTags('crm')
@ApiBearerAuth()
@RequiresModule('crm')
@UseGuards(CrmFeatureGuard)
@CrmFeature('meetings')
@Controller('crm')
export class MeetingsController {
  constructor(
    private readonly meetings: MeetingsService,
    private readonly feed: CalendarFeedService,
  ) {}

  @RequirePermission('crm_lead:read')
  @Get('meetings')
  list(@CurrentUser() user: RequestUser, @Query() query: MeetingListDto) {
    return this.meetings.list(user, query);
  }

  @RequirePermission('crm_lead:write')
  @Get('meetings/people')
  @ApiOperation({ summary: 'People of the customer who can come, and why one cannot be invited by email' })
  people(@CurrentUser() user: RequestUser, @Query() query: MeetingAboutDto) {
    return this.meetings.choices(user, query);
  }

  @RequirePermission('crm_lead:write')
  @Post('meetings')
  add(@CurrentUser() user: RequestUser, @Body() dto: AddMeetingDto) {
    return this.meetings.add(user, dto);
  }

  @RequirePermission('crm_lead:write')
  @Patch('meetings/:id')
  change(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: ChangeMeetingDto) {
    return this.meetings.change(user, id, dto);
  }

  @RequirePermission('crm_lead:write')
  @Post('meetings/:id/finish')
  @HttpCode(200)
  @ApiOperation({ summary: 'It took place, nobody came, or it is cancelled' })
  finish(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: FinishMeetingDto) {
    return this.meetings.finish(user, id, dto);
  }

  @RequirePermission('crm_lead:read')
  @Get('calendar-feed')
  @ApiOperation({ summary: 'Since when the person has a private calendar address' })
  feedState(@CurrentUser() user: RequestUser) {
    return this.feed.state(user);
  }

  @RequirePermission('crm_lead:read')
  @Post('calendar-feed')
  @ApiOperation({ summary: 'A new private calendar address, shown this once. The one before stops working' })
  makeFeed(@CurrentUser() user: RequestUser) {
    return this.feed.make(user);
  }

  @RequirePermission('crm_lead:read')
  @Delete('calendar-feed')
  removeFeed(@CurrentUser() user: RequestUser) {
    return this.feed.remove(user);
  }
}
