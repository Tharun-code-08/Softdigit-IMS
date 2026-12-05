import { BadRequestException, Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import {
  AssignIncidentDto,
  CreateIncidentDto,
  EditIncidentDto,
  IncidentActionDto,
  IncidentActionStateDto,
  IncidentLinksDto,
  IncidentNoteDto,
  IncidentReviewDto,
  IncidentsQueryDto,
  IncidentStatusDto,
  MaintenanceQueryDto,
  PublishUpdateDto,
  ReasonedChangeDto,
  RequestIdDto,
  ScheduleMaintenanceDto,
} from './platform-incidents.dto';
import { PlatformIncidentsService } from './platform-incidents.service';

const uuid = new ParseUUIDPipe();

/** Incident management (Control Center release 8). Every change takes a request id and is audited. */
@ApiTags('platform')
@ApiBearerAuth()
@Controller('platform/incidents')
@UseGuards(PlatformAdminGuard)
@Throttle({ global: { ttl: 60_000, limit: 120 } })
export class PlatformIncidentsController {
  constructor(private readonly incidents: PlatformIncidentsService) {}

  @Get()
  @ApiOperation({ summary: 'Incidents, newest first, with every open corrective action' })
  list(@Query() q: IncidentsQueryDto) {
    return this.incidents.list(q.status ?? 'active', q.cursor);
  }

  @Get('people')
  @ApiOperation({ summary: 'Platform admins an incident or action can be given to (id and name)' })
  people() {
    return this.incidents.people();
  }

  @Get(':id')
  @ApiOperation({ summary: 'One incident: timeline, customer updates, links, review and actions' })
  get(@Param('id', uuid) id: string) {
    return this.incidents.get(id);
  }

  @Post()
  @ApiOperation({ summary: 'Open an incident, manually or from an operations alert' })
  create(@CurrentUser() admin: RequestUser, @Body() dto: CreateIncidentDto) {
    return this.incidents.create(admin, dto);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Change title, severity, services, scope or impact (version checked)' })
  edit(@CurrentUser() admin: RequestUser, @Param('id', uuid) id: string, @Body() dto: EditIncidentDto) {
    return this.incidents.edit(admin, id, dto);
  }

  @Post(':id/acknowledge')
  @HttpCode(200)
  acknowledge(@CurrentUser() admin: RequestUser, @Param('id', uuid) id: string, @Body() dto: RequestIdDto) {
    return this.incidents.acknowledge(admin, id, dto.requestId);
  }

  @Post(':id/assign')
  @HttpCode(200)
  assign(@CurrentUser() admin: RequestUser, @Param('id', uuid) id: string, @Body() dto: AssignIncidentDto) {
    return this.incidents.assign(admin, id, dto);
  }

  @Post(':id/status')
  @HttpCode(200)
  status(@CurrentUser() admin: RequestUser, @Param('id', uuid) id: string, @Body() dto: IncidentStatusDto) {
    return this.incidents.setStatus(admin, id, dto);
  }

  @Post(':id/notes')
  @ApiOperation({ summary: 'Internal timeline note (never shown to customers)' })
  note(@CurrentUser() admin: RequestUser, @Param('id', uuid) id: string, @Body() dto: IncidentNoteDto) {
    return this.incidents.note(admin, id, dto.body, dto.requestId);
  }

  @Post(':id/links')
  @HttpCode(200)
  @ApiOperation({ summary: 'Link alerts, support conversations and diagnostic (request) ids' })
  link(@CurrentUser() admin: RequestUser, @Param('id', uuid) id: string, @Body() dto: IncidentLinksDto) {
    return this.incidents.link(admin, id, dto);
  }

  @Post(':id/updates')
  @Throttle({ global: { ttl: 60_000, limit: 10 } })
  @ApiOperation({ summary: 'Publish a customer-facing update to the affected workspaces (confirmed)' })
  publish(@CurrentUser() admin: RequestUser, @Param('id', uuid) id: string, @Body() dto: PublishUpdateDto) {
    return this.incidents.publish(admin, id, dto);
  }

  @Put(':id/review')
  @ApiOperation({ summary: 'Post-incident review (resolved incidents; version checked)' })
  review(@CurrentUser() admin: RequestUser, @Param('id', uuid) id: string, @Body() dto: IncidentReviewDto) {
    return this.incidents.review(admin, id, dto);
  }

  @Post(':id/actions')
  @ApiOperation({ summary: 'Add a corrective action with an owner and a due date' })
  addAction(@CurrentUser() admin: RequestUser, @Param('id', uuid) id: string, @Body() dto: IncidentActionDto) {
    return this.incidents.addAction(admin, id, dto);
  }

  @Post(':id/actions/:actionId/state')
  @HttpCode(200)
  actionState(@CurrentUser() admin: RequestUser, @Param('id', uuid) id: string, @Param('actionId', uuid) actionId: string, @Body() dto: IncidentActionStateDto) {
    return this.incidents.setActionDone(admin, id, actionId, dto.done, dto.requestId);
  }
}

/** Maintenance windows (Control Center release 8). */
@ApiTags('platform')
@ApiBearerAuth()
@Controller('platform/maintenance')
@UseGuards(PlatformAdminGuard)
@Throttle({ global: { ttl: 60_000, limit: 60 } })
export class PlatformMaintenanceController {
  constructor(private readonly incidents: PlatformIncidentsService) {}

  @Get()
  list(@Query() q: MaintenanceQueryDto) {
    return this.incidents.maintenance(q.when ?? 'upcoming');
  }

  @Post()
  @ApiOperation({ summary: 'Schedule a maintenance window; affected workspaces see a banner from 7 days before' })
  schedule(@CurrentUser() admin: RequestUser, @Body() dto: ScheduleMaintenanceDto) {
    return this.incidents.schedule(admin, dto);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@CurrentUser() admin: RequestUser, @Param('id', uuid) id: string, @Body() dto: ReasonedChangeDto) {
    return this.incidents.cancelMaintenance(admin, id, dto.reason, dto.requestId);
  }
}

/**
 * Service notices for the signed-in person's workspace (web banner; additive for mobile). The workspace comes from
 * the session, never from the request.
 */
@ApiTags('status')
@ApiBearerAuth()
@Controller('status')
@Throttle({ global: { ttl: 60_000, limit: 30 } })
export class StatusNoticesController {
  constructor(private readonly incidents: PlatformIncidentsService) {}

  @Get('notices')
  @ApiOperation({ summary: 'Published incident updates and maintenance affecting this workspace' })
  notices(@CurrentUser() user: RequestUser) {
    if (!user?.companyId) throw new BadRequestException('Choose a workspace first.');
    return this.incidents.notices(user.companyId);
  }
}
