import { AllowHrAlone } from '../../common/decorators/allow-hr-alone.decorator';
import {
  Controller,
  Get,
  Post,
  Patch,
  Put,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  ForbiddenException,
  HttpCode,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags, ApiQuery } from '@nestjs/swagger';
import { JwtAuthGuard } from '@/common/guards/jwt-auth.guard';
import { RolesGuard } from '@/common/guards/roles.guard';
import { AuthenticatedOnly } from '@/common/decorators/authenticated-only.decorator';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { Roles } from '@/common/decorators/roles.decorator';
import { opensCrm } from '@/common/auth/crm-openers';
import { isOwnerOrHr } from '@/common/auth/hr-office.service';
import { ModuleAccessService } from '@/common/config/module-access.service';
import { phoneAppHas } from '@/common/context/phone-app-request';
import { requireCompanyId } from '@/common/utils/shop-scope';
import type { RequestUser } from '@/common/types/request-user';
import { RoleName } from '@prisma/client';
import { NotificationService, NotificationPreferenceService } from './services';
import type { Opens } from './services/notification.service';
import {
  CreateNotificationDto,
  NotificationResponseDto,
  NotificationListResponseDto,
  NotificationFilterDto,
  UpdateNotificationPreferenceDto,
  NotificationPreferenceResponseDto,
} from './dto';
import { RequiresModule } from '../../common/config/requires-module.decorator';

const OWN_NOTIFICATIONS = "The caller's own notifications and preferences";

@ApiTags('Notifications')
@RequiresModule('notifications')
@Controller('notifications')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class NotificationController {
  private readonly logger = new Logger(NotificationController.name);

  constructor(
    private readonly notificationService: NotificationService,
    private readonly preferenceService: NotificationPreferenceService,
    private readonly modules: ModuleAccessService,
  ) {}

  /** What the person may open, which decides what their phone is told. The CRM is asked about only for a build that has it. */
  private async opens(user: RequestUser): Promise<Opens> {
    return { hr: isOwnerOrHr(user), crm: phoneAppHas('crm') && (await opensCrm(this.modules, user)) };
  }

  @Post()
  @Roles(RoleName.OWNER, RoleName.ADMIN)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create and send a notification' })
  @ApiResponse({ status: 201, type: NotificationResponseDto })
  async createNotification(
    @Body() dto: CreateNotificationDto,
    @CurrentUser() user: RequestUser,
  ): Promise<NotificationResponseDto> {
    this.logger.debug(`Creating notification for user ${user.id}`);
    const companyId = await this.adminTarget(user, dto.userId);
    return this.notificationService.create(dto, user.id, companyId);
  }

  /** Whom an administrator may act on: somebody in their company, and an Owner only as an Owner. */
  private async adminTarget(user: RequestUser, userId: string): Promise<string> {
    const companyId = requireCompanyId(user);
    const role = await this.notificationService.roleIn(userId, companyId);
    if (role === RoleName.OWNER && user.role !== RoleName.OWNER) {
      throw new ForbiddenException('Only an Owner can manage the notifications of an Owner');
    }
    return companyId;
  }

  /** Whose settings an administrator may change. They count in every company that person belongs to. */
  private async settingsTarget(user: RequestUser, userId: string): Promise<string> {
    const companyId = await this.adminTarget(user, userId);
    await this.preferenceService.assertMayChange(userId, user.id);
    return companyId;
  }

  @AuthenticatedOnly(OWN_NOTIFICATIONS)
  @AllowHrAlone()
  @Get()
  @ApiOperation({ summary: 'Get notifications for current user' })
  @ApiResponse({ status: 200, type: NotificationListResponseDto })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 20 })
  @ApiQuery({ name: 'isRead', required: false, type: Boolean })
  @ApiQuery({ name: 'module', required: false, type: String })
  @ApiQuery({ name: 'priority', required: false, type: String })
  async getNotifications(
    @Query() filter: NotificationFilterDto,
    @CurrentUser() user: RequestUser,
  ): Promise<NotificationListResponseDto> {
    const { data, total, unreadCount } = await this.notificationService.getNotifications(
      user.id,
      user.companyId!,
      filter,
      await this.opens(user),
    );

    const page = filter.page || 1;
    const limit = filter.limit || 20;
    const hasMore = page * limit < total;

    return {
      data: data as NotificationResponseDto[],
      total,
      page,
      limit,
      unreadCount,
      hasMore,
    };
  }

  @AuthenticatedOnly(OWN_NOTIFICATIONS)
  @AllowHrAlone()
  @Get('/unread/count')
  @ApiOperation({ summary: 'Get unread notification count' })
  @ApiResponse({ status: 200, schema: { properties: { count: { type: 'number' } } } })
  async getUnreadCount(
    @CurrentUser() user: RequestUser,
  ): Promise<{ count: number }> {
    const count = await this.notificationService.getUnreadCount(user.id, user.companyId!, await this.opens(user));
    return { count };
  }

  @AuthenticatedOnly(OWN_NOTIFICATIONS)
  @Get(':id')
  @ApiOperation({ summary: 'Get a single notification' })
  @ApiResponse({ status: 200, type: NotificationResponseDto })
  async getNotification(
    @Param('id') notificationId: string,
    @CurrentUser() user: any,
  ): Promise<NotificationResponseDto> {
    return this.notificationService.getNotification(notificationId, user.id);
  }

  @AuthenticatedOnly(OWN_NOTIFICATIONS)
  @AllowHrAlone()
  @Patch(':id/read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark notification as read' })
  @ApiResponse({ status: 200, type: NotificationResponseDto })
  async markAsRead(
    @Param('id') notificationId: string,
    @CurrentUser() user: any,
  ): Promise<NotificationResponseDto> {
    return this.notificationService.markAsRead(notificationId, user.id);
  }

  @AuthenticatedOnly(OWN_NOTIFICATIONS)
  @AllowHrAlone()
  @Patch('/read-all')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark all notifications as read' })
  @ApiResponse({ status: 200, schema: { properties: { updated: { type: 'number' } } } })
  async markAllAsRead(
    @CurrentUser() user: RequestUser,
  ): Promise<{ updated: number }> {
    const result = await this.notificationService.markAllAsRead(user.id, user.companyId!, await this.opens(user));
    return result;
  }

  @AuthenticatedOnly(OWN_NOTIFICATIONS)
  @AllowHrAlone()
  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete a notification' })
  @ApiResponse({ status: 200, type: NotificationResponseDto })
  async deleteNotification(
    @Param('id') notificationId: string,
    @CurrentUser() user: any,
  ): Promise<NotificationResponseDto> {
    return this.notificationService.delete(notificationId, user.id, user.companyId!);
  }

  // Returns every matching notification in the company, not only the caller's.
  @Roles(RoleName.OWNER, RoleName.ADMIN)
  @Get('/reference/:referenceType/:referenceId')
  @ApiOperation({ summary: 'Get notifications for a specific reference' })
  @ApiResponse({ status: 200, type: [NotificationResponseDto] })
  async getNotificationsByReference(
    @Param('referenceType') referenceType: string,
    @Param('referenceId') referenceId: string,
    @CurrentUser() user: any,
  ): Promise<NotificationResponseDto[]> {
    return this.notificationService.getNotificationsByReference(referenceType, referenceId, user.companyId!);
  }

  // ========== PREFERENCES ENDPOINTS ==========

  @AuthenticatedOnly(OWN_NOTIFICATIONS)
  @AllowHrAlone()
  @Get('preferences/my')
  @ApiOperation({ summary: 'Get current user notification preferences' })
  @ApiResponse({ status: 200, type: NotificationPreferenceResponseDto })
  async getMyPreferences(
    @CurrentUser() user: any,
  ): Promise<NotificationPreferenceResponseDto> {
    return this.preferenceService.getOwnPreferences(user.id, user.companyId!);
  }

  @Get('preferences/:userId')
  @ApiOperation({ summary: 'Get user notification preferences (admin)' })
  @ApiResponse({ status: 200, type: NotificationPreferenceResponseDto })
  @Roles(RoleName.OWNER, RoleName.ADMIN)
  async getUserPreferences(
    @Param('userId') userId: string,
    @CurrentUser() user: RequestUser,
  ): Promise<NotificationPreferenceResponseDto> {
    await this.adminTarget(user, userId);
    return this.preferenceService.getPreferences(userId);
  }

  @AuthenticatedOnly(OWN_NOTIFICATIONS)
  @AllowHrAlone()
  @Put('preferences/my')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Update current user notification preferences' })
  @ApiResponse({ status: 200, type: NotificationPreferenceResponseDto })
  async updateMyPreferences(
    @Body() dto: UpdateNotificationPreferenceDto,
    @CurrentUser() user: any,
  ): Promise<NotificationPreferenceResponseDto> {
    return this.preferenceService.updateOwnPreferences(user.id, user.companyId!, dto);
  }

  @Put('preferences/:userId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Update user notification preferences (admin)' })
  @ApiResponse({ status: 200, type: NotificationPreferenceResponseDto })
  @Roles(RoleName.OWNER, RoleName.ADMIN)
  async updateUserPreferences(
    @Param('userId') userId: string,
    @Body() dto: UpdateNotificationPreferenceDto,
    @CurrentUser() user: RequestUser,
  ): Promise<NotificationPreferenceResponseDto> {
    const companyId = await this.settingsTarget(user, userId);
    return this.preferenceService.updatePreferences(userId, companyId, dto);
  }

  @Post('preferences/:userId/reset')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reset user preferences to defaults' })
  @ApiResponse({ status: 200, type: NotificationPreferenceResponseDto })
  @Roles(RoleName.OWNER, RoleName.ADMIN)
  async resetPreferences(
    @Param('userId') userId: string,
    @CurrentUser() user: RequestUser,
  ): Promise<NotificationPreferenceResponseDto> {
    const companyId = await this.settingsTarget(user, userId);
    return this.preferenceService.resetToDefaults(userId, companyId);
  }

  @Post('preferences/:userId/toggle-all')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Toggle all preferences for a user' })
  @ApiResponse({ status: 200, type: NotificationPreferenceResponseDto })
  @Roles(RoleName.OWNER, RoleName.ADMIN)
  async toggleAllPreferences(
    @Param('userId') userId: string,
    @Body() body: { enable: boolean },
    @CurrentUser() user: RequestUser,
  ): Promise<NotificationPreferenceResponseDto> {
    const companyId = await this.settingsTarget(user, userId);
    return this.preferenceService.bulkToggle(userId, companyId, body.enable);
  }
}

