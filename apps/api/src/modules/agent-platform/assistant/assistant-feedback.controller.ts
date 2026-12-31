import { Body, Controller, ForbiddenException, Get, Param, ParseUUIDPipe, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsIn, IsOptional, Matches, ValidateIf } from 'class-validator';
import { AuthenticatedOnly } from '@/common/decorators/authenticated-only.decorator';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import type { RequestUser } from '@/common/types/request-user';
import { PlatformAdminGuard } from '@/modules/platform/platform-admin.guard';
import {
  AssistantFeedbackService,
  FEEDBACK_REASONS,
  FEEDBACK_VALUES,
  type FeedbackReason,
  type FeedbackSummary,
  type FeedbackValue,
  type FeedbackView,
} from './assistant-feedback.service';

export class FeedbackDto {
  @ApiProperty({ enum: FEEDBACK_VALUES, nullable: true, description: 'null removes your feedback' })
  @ValidateIf((dto: FeedbackDto) => dto.value !== null)
  @IsIn(FEEDBACK_VALUES)
  value!: FeedbackValue | null;

  @ApiPropertyOptional({ enum: FEEDBACK_REASONS, nullable: true, description: 'Why it did not help, or why it is reported (thumbs down only)' })
  @IsOptional()
  @IsIn(FEEDBACK_REASONS)
  reason?: FeedbackReason | null;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class FeedbackSummaryQueryDto {
  @ApiPropertyOptional({ example: '2026-11-01', description: 'First day, India time (default: 30 days before `to`)' })
  @IsOptional()
  @Matches(DATE, { message: 'from must be a date like 2026-11-01' })
  from?: string;

  @ApiPropertyOptional({ example: '2026-11-30', description: 'Last day, India time (default: today)' })
  @IsOptional()
  @Matches(DATE, { message: 'to must be a date like 2026-11-30' })
  to?: string;
}

/** Thumbs up or down on the assistant's replies: each person on their own replies only. */
@ApiTags('agent-platform/assistant')
@ApiBearerAuth()
@Controller('assistant/messages')
@AuthenticatedOnly('Any signed-in user, on replies in their own chats only (others are not found)')
export class AssistantFeedbackController {
  constructor(private readonly feedback: AssistantFeedbackService) {}

  @Put(':id/feedback')
  @Throttle({ global: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'Rate a reply: up, down (with an optional reason), or null to remove' })
  async set(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: FeedbackDto): Promise<{ feedback: FeedbackView | null }> {
    if (!user.companyId) throw new ForbiddenException('Select a company to use the assistant.');
    return { feedback: await this.feedback.set(user, id, body.value, body.reason) };
  }
}

/**
 * Feedback totals for platform admins: counts by day, reason, model and prompt version across the platform. Nothing in
 * it names a company or a person, and no reply text is ever returned, so there is nothing to audit per tenant.
 */
@ApiTags('platform')
@ApiBearerAuth()
@Controller('platform/assistant-feedback')
@AuthenticatedOnly('PlatformAdminGuard: platform admins only; totals with no tenant, user or text')
@UseGuards(PlatformAdminGuard)
export class PlatformAssistantFeedbackController {
  constructor(private readonly feedback: AssistantFeedbackService) {}

  @Get()
  @ApiOperation({ summary: 'Assistant reply feedback totals across the platform (no tenant, user or text)' })
  summary(@Query() query: FeedbackSummaryQueryDto): Promise<FeedbackSummary> {
    return this.feedback.summary({ from: query.from, to: query.to });
  }
}
