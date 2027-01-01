import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
  Logger,
  Req,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApprovalType } from '@prisma/client';
import { assertStepUp } from '../../common/auth/step-up';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags, ApiQuery } from '@nestjs/swagger';
import { JwtAuthGuard } from '@/common/guards/jwt-auth.guard';
import { AuthenticatedOnly } from '@/common/decorators/authenticated-only.decorator';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { requireCompanyId } from '@/common/utils/shop-scope';
import type { RequestUser } from '@/common/types/request-user';
import { ApprovalService } from './services';
import {
  CreateApprovalRequestDto,
  ApprovalRequestResponseDto,
  ApproveApprovalDto,
  RejectApprovalDto,
  AddApprovalCommentDto,
  ApprovalCommentResponseDto,
  ApprovalListResponseDto,
  ApprovalFilterDto,
  ReassignApprovalDto,
} from './dto';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { isShopScopedRole } from '../../common/utils/shop-scope';
import { cannotSendReasons } from '../stocktake/stocktake-rules';
import { SaveKey } from '../../common/decorators/save-key.decorator';

@ApiTags('Approvals')
@RequiresModule('approvals')
@AuthenticatedOnly('Open to company users; ApprovalService limits approve/reject to the assignee and escalate to the requester, assignee or an admin')
@Controller('approvals')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class ApprovalController {
  private readonly logger = new Logger(ApprovalController.name);

  constructor(private readonly approvalService: ApprovalService, private readonly config: ConfigService) {}

  /** Approvals from the phone app that move money or stock need a step-up pass (mobile A10); others do not. */
  private static readonly STEP_UP_TYPES: readonly ApprovalType[] = [ApprovalType.JOURNAL_ENTRY, ApprovalType.PAYMENT_ENTRY, ApprovalType.INVENTORY_ADJUSTMENT];

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create an approval request' })
  @ApiResponse({ status: 201, type: ApprovalRequestResponseDto })
  async createApprovalRequest(
    @Body() dto: CreateApprovalRequestDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApprovalRequestResponseDto> {
    this.logger.debug(`Creating approval request for reference ${dto.referenceId}`);
    return this.approvalService.createApprovalRequest(dto, user.id, requireCompanyId(user));
  }

  @Get()
  @ApiOperation({ summary: 'Get pending approvals for current user' })
  @ApiResponse({ status: 200, type: ApprovalListResponseDto })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 20 })
  @ApiQuery({ name: 'status', required: false, enum: ['PENDING', 'APPROVED', 'REJECTED'] })
  @ApiQuery({ name: 'approvalType', required: false, type: String })
  @ApiQuery({ name: 'sortBy', required: false, enum: ['createdAt', 'requiredAt', 'amount'] })
  @ApiQuery({ name: 'sortOrder', required: false, enum: ['asc', 'desc'] })
  async getApprovals(
    @Query() filter: ApprovalFilterDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApprovalListResponseDto> {
    const { data, total, pendingCount } = await this.approvalService.getApprovals(user.id, requireCompanyId(user), filter, participantOf(user));

    const page = filter.page || 1;
    const limit = filter.limit || 20;
    const hasMore = page * limit < total;

    return {
      data: data as ApprovalRequestResponseDto[],
      total,
      pendingCount,
      page,
      limit,
      hasMore,
    };
  }

  @Get('/stats/summary')
  @ApiOperation({ summary: 'Get approval stats for company' })
  @ApiResponse({ status: 200 })
  async getApprovalStats(
    @CurrentUser() user: RequestUser,
    @Query('box') box?: string,
  ): Promise<{ pending: number; approved: number; rejected: number }> {
    return this.approvalService.getApprovalStats(requireCompanyId(user), user.id, box === 'sent' || box === 'all' ? box : 'mine', participantOf(user));
  }

  @Get('/count/pending')
  @ApiOperation({ summary: 'Get pending approval count' })
  @ApiResponse({ status: 200, schema: { properties: { count: { type: 'number' } } } })
  async getPendingCount(
    @CurrentUser() user: RequestUser,
  ): Promise<{ count: number }> {
    const count = await this.approvalService.getPendingApprovalsCount(requireCompanyId(user), user.id);
    return { count };
  }

  @Get(':approvalId')
  @ApiOperation({ summary: 'Get a single approval request' })
  @ApiResponse({ status: 200, type: ApprovalRequestResponseDto })
  async getApproval(
    @Param('approvalId') approvalId: string,
    @CurrentUser() user: RequestUser,
  ): Promise<ApprovalRequestResponseDto> {
    return this.approvalService.getApproval(approvalId, requireCompanyId(user), participantOf(user));
  }

  @Post(':approvalId/approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve an approval request' })
  @ApiResponse({ status: 200, type: ApprovalRequestResponseDto })
  async approveApproval(
    @Param('approvalId') approvalId: string,
    @Body() dto: ApproveApprovalDto,
    @CurrentUser() user: RequestUser,
    @Req() req: { headers: Record<string, unknown> },
  ): Promise<ApprovalRequestResponseDto> {
    this.logger.debug(`Approving approval request ${approvalId}`);
    if (user.appDeviceId) {
      const approval = await this.approvalService.getApproval(approvalId, requireCompanyId(user), participantOf(user));
      if (ApprovalController.STEP_UP_TYPES.includes(approval.approvalType)) assertStepUp(this.config, req.headers, user);
    }
    return this.approvalService.approve(approvalId, user.id, requireCompanyId(user), dto, { fromPhoneApp: cannotSendReasons(user.appDeviceId, req.headers['x-client-capabilities']) });
  }

  @Post(':approvalId/reject')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reject an approval request' })
  @ApiResponse({ status: 200, type: ApprovalRequestResponseDto })
  async rejectApproval(
    @Param('approvalId') approvalId: string,
    @Body() dto: RejectApprovalDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApprovalRequestResponseDto> {
    this.logger.debug(`Rejecting approval request ${approvalId}`);
    return this.approvalService.reject(approvalId, user.id, requireCompanyId(user), dto);
  }

  // ========== COMMENTS ENDPOINTS ==========

  @Get(':approvalId/comments')
  @ApiOperation({ summary: 'Get comments for an approval request' })
  @ApiResponse({ status: 200, type: [ApprovalCommentResponseDto] })
  async getComments(
    @Param('approvalId') approvalId: string,
    @CurrentUser() user: RequestUser,
  ): Promise<ApprovalCommentResponseDto[]> {
    return this.approvalService.getComments(approvalId, requireCompanyId(user), participantOf(user));
  }

  @Post(':approvalId/comments')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Add a comment to an approval request' })
  @ApiResponse({ status: 201, type: ApprovalCommentResponseDto })
  async addComment(
    @Param('approvalId') approvalId: string,
    @Body() dto: AddApprovalCommentDto,
    @CurrentUser() user: RequestUser,
    @SaveKey() idempotencyKey?: string,
  ): Promise<ApprovalCommentResponseDto> {
    return this.approvalService.addComment(approvalId, user.id, requireCompanyId(user), dto.comment, participantOf(user), idempotencyKey);
  }

  // ========== REASSIGNING ==========

  @Get(':approvalId/assignees')
  @ApiOperation({ summary: 'People this request could be given to' })
  async assignees(@Param('approvalId') approvalId: string, @CurrentUser() user: RequestUser): Promise<{ id: string; name: string }[]> {
    await this.approvalService.getApproval(approvalId, requireCompanyId(user), participantOf(user));
    return this.approvalService.assignees(approvalId, requireCompanyId(user));
  }

  @Post(':approvalId/reassign')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Give a pending request to another approver' })
  async reassign(
    @Param('approvalId') approvalId: string,
    @Body() dto: ReassignApprovalDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApprovalRequestResponseDto> {
    await this.approvalService.getApproval(approvalId, requireCompanyId(user), participantOf(user));
    return this.approvalService.reassign(approvalId, requireCompanyId(user), dto, { id: user.id, role: user.role });
  }

  // ========== ESCALATION ENDPOINTS ==========

  @Post(':approvalId/escalate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Escalate an approval request' })
  @ApiResponse({ status: 200 })
  async escalateApproval(
    @Param('approvalId') approvalId: string,
    @Body() body: { escalatedTo: string },
    @CurrentUser() user: RequestUser,
  ): Promise<{ success: boolean }> {
    await this.approvalService.getApproval(approvalId, requireCompanyId(user), participantOf(user));
    await this.approvalService.escalateApproval(
      approvalId,
      requireCompanyId(user),
      body.escalatedTo,
      user.id,
      user.role,
    );
    return { success: true };
  }

  @Post(':approvalId/check-escalation')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Check if approval needs escalation' })
  @ApiResponse({ status: 200 })
  async checkEscalation(
    @Param('approvalId') approvalId: string,
    @CurrentUser() user: RequestUser,
  ): Promise<{ checked: boolean }> {
    await this.approvalService.checkEscalation(approvalId, requireCompanyId(user), user.id, user.role);
    return { checked: true };
  }
}

/** B6.1a-3: a shop-scoped person is limited to the approvals they take part in. */
function participantOf(user: RequestUser): string | undefined {
  return isShopScopedRole(user.role) ? user.id : undefined;
}
