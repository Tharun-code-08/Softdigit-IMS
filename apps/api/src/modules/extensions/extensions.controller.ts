import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import type { RequestUser } from '../../common/types/request-user';
import { ExtensionAuditQueryDto, ExtensionManifestDto, RollbackExtensionDto } from './dto/extensions.dto';
import { ExtensionLifecycleService } from './extension-lifecycle.service';
import { extensionIdPipe } from './extension-params';
import { RequiresPlanFeature } from '../billing/decorators/requires-plan-feature.decorator';

/**
 * Tenant extension management (#196): the company's own owners and admins, for
 * their own company only (TenantContext + RLS). Lifecycle changes are rate limited.
 */
@ApiTags('extensions')
@ApiBearerAuth()
@RequiresModule('settings')
@UseGuards(RolesGuard)
@RequirePermission('settings:read')
// Plus only: installing and changing extensions. Installed extensions keep running on any plan
// (ExtensionRuntimeController is not gated), so a downgrade breaks nothing.
@RequiresPlanFeature('customization')
@Controller('settings/extensions')
export class ExtensionsController {
  constructor(private readonly lifecycle: ExtensionLifecycleService) {}

  @Get()
  @ApiOperation({ summary: "This company's extensions with status, version and current compatibility" })
  list() {
    return this.lifecycle.list();
  }

  @RequirePermission('settings:write')
  @Post('validate')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 30 } })
  @ApiOperation({ summary: 'Validation preview: every problem and the compatibility checks, without installing' })
  validate(@Body() body: ExtensionManifestDto) {
    return this.lifecycle.validate(body.manifest);
  }

  @RequirePermission('settings:write')
  @Post()
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Install a validated manifest (installed, not yet enabled)' })
  install(@Body() body: ExtensionManifestDto, @CurrentUser() actor: RequestUser) {
    return this.lifecycle.install(body.manifest, actor);
  }

  @Get('audit')
  @ApiOperation({ summary: 'Extension lifecycle history of this company, newest first' })
  audit(@Query() query: ExtensionAuditQueryDto) {
    return this.lifecycle.auditTrail({ take: query.take ?? 50, cursor: query.cursor });
  }

  @Get(':extensionId')
  @ApiOperation({ summary: 'One extension: versions, registered identifiers, data in use and compatibility' })
  detail(@Param('extensionId', extensionIdPipe) extensionId: string) {
    return this.lifecycle.detail(extensionId);
  }

  @Get(':extensionId/audit')
  @ApiOperation({ summary: "One extension's lifecycle history, newest first" })
  extensionAudit(@Param('extensionId', extensionIdPipe) extensionId: string, @Query() query: ExtensionAuditQueryDto) {
    return this.lifecycle.auditTrail({ extensionId, take: query.take ?? 50, cursor: query.cursor });
  }

  @RequirePermission('settings:write')
  @Post(':extensionId/enable')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Enable an installed or disabled extension (re-checks modules and compatibility)' })
  enable(@Param('extensionId', extensionIdPipe) extensionId: string, @CurrentUser() actor: RequestUser) {
    return this.lifecycle.enable(extensionId, actor);
  }

  @RequirePermission('settings:write')
  @Post(':extensionId/disable')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Disable an enabled extension; its data is kept' })
  disable(@Param('extensionId', extensionIdPipe) extensionId: string, @CurrentUser() actor: RequestUser) {
    return this.lifecycle.disable(extensionId, actor);
  }

  @RequirePermission('settings:write')
  @Post(':extensionId/upgrade')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Upgrade to a newer manifest version; on any failure the current version stays active' })
  upgrade(@Param('extensionId', extensionIdPipe) extensionId: string, @Body() body: ExtensionManifestDto, @CurrentUser() actor: RequestUser) {
    return this.lifecycle.upgrade(extensionId, body.manifest, actor);
  }

  @RequirePermission('settings:write')
  @Post(':extensionId/rollback')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Re-activate a version this company installed before' })
  rollback(@Param('extensionId', extensionIdPipe) extensionId: string, @Body() body: RollbackExtensionDto, @CurrentUser() actor: RequestUser) {
    return this.lifecycle.rollback(extensionId, body.version, actor);
  }

  @Get(':extensionId/uninstall-preview')
  @ApiOperation({ summary: 'What an uninstall would release and keep, and anything that blocks it' })
  uninstallPreview(@Param('extensionId', extensionIdPipe) extensionId: string) {
    return this.lifecycle.uninstallPreview(extensionId);
  }

  @RequirePermission('settings:write')
  @Post(':extensionId/uninstall')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Uninstall a disabled extension with no records; version history and audit are kept' })
  uninstall(@Param('extensionId', extensionIdPipe) extensionId: string, @CurrentUser() actor: RequestUser) {
    return this.lifecycle.uninstall(extensionId, actor);
  }
}
