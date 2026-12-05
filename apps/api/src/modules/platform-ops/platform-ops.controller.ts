import { BadRequestException, Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import {
  AcknowledgeAlertDto,
  AlertRulesDto,
  AlertsQueryDto,
  FailedJobsQueryDto,
  HistoryQueryDto,
  JobFailuresQueryDto,
  PauseQueueDto,
  ReasonedChangeDto,
} from './platform-ops.dto';
import { PlatformOpsService } from './platform-ops.service';

const uuid = new ParseUUIDPipe();
/** Queue names and job ids as BullMQ writes them; nothing else reaches Redis. */
const QUEUE = /^[a-z0-9:_-]{1,100}$/i;
const JOB = /^[A-Za-z0-9:_.-]{1,200}$/;

function name(value: string) {
  if (!QUEUE.test(value)) throw new BadRequestException('Not a queue name');
  return value;
}

/**
 * System Operations (Control Center release 7): service health with history, queues and failed
 * jobs, safe retry and pause, diagnostics by request id, resources and alerts.
 */
@ApiTags('platform')
@ApiBearerAuth()
@Controller('platform/ops')
@UseGuards(PlatformAdminGuard)
@Throttle({ global: { ttl: 60_000, limit: 120 } })
export class PlatformOpsController {
  constructor(private readonly ops: PlatformOpsService) {}

  @Get('health')
  @ApiOperation({ summary: 'Live dependency checks (liveness and readiness) and server resources' })
  health() {
    return this.ops.healthNow();
  }

  @Get('health/history')
  @ApiOperation({ summary: 'Stored scheduled checks per component (kept 14 days)' })
  history(@Query() q: HistoryQueryDto) {
    return this.ops.history(q.hours ?? 24);
  }

  @Post('checks/run')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 6 } })
  @ApiOperation({ summary: 'Run the scheduled check now: store history and evaluate the alert rules' })
  runChecks(@CurrentUser() admin: RequestUser) {
    return this.ops.runChecks(admin);
  }

  @Get('queues')
  @ApiOperation({ summary: 'Every queue: depth, active, failed, oldest waiting job, workers, paused, retry policy' })
  queues() {
    return this.ops.queueOverview();
  }

  @Get('queues/:name/failed')
  @ApiOperation({ summary: "Failed jobs BullMQ still keeps on a queue: references and a redacted error, never the payload" })
  failed(@Param('name') queue: string, @Query() q: FailedJobsQueryDto) {
    return this.ops.failedJobs(name(queue), q.limit);
  }

  @Post('queues/:name/jobs/:jobId/retry')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 30 } })
  @ApiOperation({ summary: 'Run a failed job again, only on queues known to be safe to repeat' })
  retry(@CurrentUser() admin: RequestUser, @Param('name') queue: string, @Param('jobId') jobId: string, @Body() dto: ReasonedChangeDto) {
    if (!JOB.test(jobId)) throw new BadRequestException('Not a job id');
    return this.ops.retry(admin, name(queue), jobId, dto);
  }

  @Post('queues/:name/pause')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 10 } })
  @ApiOperation({ summary: 'Pause a queue for every worker (type the queue name to confirm)' })
  pause(@CurrentUser() admin: RequestUser, @Param('name') queue: string, @Body() dto: PauseQueueDto) {
    return this.ops.setPaused(admin, name(queue), true, dto);
  }

  @Post('queues/:name/resume')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 10 } })
  @ApiOperation({ summary: 'Resume a paused queue' })
  resume(@CurrentUser() admin: RequestUser, @Param('name') queue: string, @Body() dto: ReasonedChangeDto) {
    return this.ops.setPaused(admin, name(queue), false, dto);
  }

  @Get('job-failures')
  @ApiOperation({ summary: 'Recorded terminal job failures, redacted, newest first' })
  jobFailures(@Query() q: JobFailuresQueryDto) {
    return this.ops.jobFailures(q);
  }

  @Get('job-failures/:id')
  @ApiOperation({ summary: 'One recorded failure with its redacted stack (audited)' })
  jobFailure(@CurrentUser() admin: RequestUser, @Param('id', uuid) id: string) {
    return this.ops.jobFailure(admin, id);
  }

  @Get('trace/:requestId')
  @ApiOperation({ summary: 'Audit rows, background work and job failures recorded under one request id' })
  trace(@Param('requestId') requestId: string) {
    return this.ops.trace(requestId);
  }

  @Get('resources')
  @ApiOperation({ summary: 'API latency and errors, database connections and slow queries, storage, rate limits, email trends' })
  resources() {
    return this.ops.resources();
  }

  @Get('alerts')
  @ApiOperation({ summary: 'Operations alerts: live (open or acknowledged), resolved or all' })
  alerts(@Query() q: AlertsQueryDto) {
    return this.ops.listAlerts(q.status ?? 'live');
  }

  @Post('alerts/:id/acknowledge')
  @HttpCode(200)
  @ApiOperation({ summary: 'Take ownership of a live alert, with a note' })
  acknowledge(@CurrentUser() admin: RequestUser, @Param('id', uuid) id: string, @Body() dto: AcknowledgeAlertDto) {
    return this.ops.acknowledge(admin, id, dto.note);
  }

  @Get('alert-rules')
  @ApiOperation({ summary: 'Alert thresholds, how long a problem must last, and the cooldown' })
  rules() {
    return this.ops.rulesView();
  }

  @Put('alert-rules')
  @Throttle({ global: { ttl: 60_000, limit: 10 } })
  @ApiOperation({ summary: 'Replace the alert rules (validated against each rule range)' })
  setRules(@CurrentUser() admin: RequestUser, @Body() dto: AlertRulesDto) {
    return this.ops.setRules(admin, dto);
  }
}
