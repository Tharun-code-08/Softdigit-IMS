import { BadRequestException, Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { RequirePermission } from '../decorators/require-permission.decorator';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../decorators/current-user.decorator';
import type { RequestUser } from '../types/request-user';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';
import { RolesGuard } from '../guards/roles.guard';
import { FormStudioService } from './form-studio.service';
import { RequiresPlanFeature } from '../../modules/billing/decorators/requires-plan-feature.decorator';

@ApiTags('tenant forms')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@RequirePermission('settings:read')
// Plus only: designing forms. Reading the published forms stays open.
@RequiresPlanFeature('customization')
@Controller('forms')
export class FormStudioController {
  constructor(private readonly forms: FormStudioService) {}

  @Get()
  @ApiOperation({ summary: 'List tenant form definitions' })
  list(@CurrentUser() user: RequestUser, @Query('module') moduleKey?: string) { return this.forms.list(user.companyId!, moduleKey); }

  @Get(':moduleKey/:formKey')
  @ApiOperation({ summary: 'Get the published runtime form contract' })
  get(@CurrentUser() user: RequestUser, @Param('moduleKey') moduleKey: string, @Param('formKey') formKey: string, @Query('version') version?: string) {
    const parsed = version === undefined ? undefined : Number(version);
    if (parsed !== undefined && (!Number.isInteger(parsed) || parsed < 1)) throw new BadRequestException('version must be a positive integer');
    return this.forms.get(user.companyId!, moduleKey, formKey, parsed);
  }

  @RequirePermission('settings:write')
  @Post('validate')
  @ApiOperation({ summary: 'Validate a form draft without publishing' })
  validate(@CurrentUser() user: RequestUser, @Body() body: unknown) { return this.forms.validate(user.companyId!, body); }

  @RequirePermission('settings:write')
  @Post()
  @ApiOperation({ summary: 'Publish a new immutable form version' })
  publish(@CurrentUser() user: RequestUser, @Body() body: unknown) { return this.forms.publish(user.companyId!, body); }

  @RequirePermission('settings:write')
  @Post(':moduleKey/:formKey/rollback')
  @ApiOperation({ summary: 'Publish a copy of an earlier version' })
  rollback(@CurrentUser() user: RequestUser, @Param('moduleKey') moduleKey: string, @Param('formKey') formKey: string, @Body() body: { version: number }) {
    return this.forms.rollback(user.companyId!, moduleKey, formKey, body.version);
  }
}
