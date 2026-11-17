import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { RequirePermission } from '../decorators/require-permission.decorator';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../decorators/current-user.decorator';
import type { RequestUser } from '../types/request-user';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';
import { RolesGuard } from '../guards/roles.guard';
import { IndustryTemplateService } from './industry-template.service';

@ApiTags('industry templates')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@RequirePermission('settings:read')
@Controller('industry-templates')
export class IndustryTemplateController {
  constructor(private readonly templates: IndustryTemplateService) {}

  @Get()
  list(@CurrentUser() user: RequestUser) { return this.templates.list(user.companyId!); }

  @Get(':key')
  get(@CurrentUser() user: RequestUser, @Param('key') key: string, @Query('version') version?: string) {
    const parsed = version === undefined ? undefined : Number(version);
    return this.templates.get(user.companyId!, key, parsed);
  }

  @RequirePermission('settings:write')
  @Post(':key/preview')
  @ApiOperation({ summary: 'Preview template changes without touching drafts' })
  preview(@CurrentUser() user: RequestUser, @Param('key') key: string, @Body() body: { version?: number }) { return this.templates.preview(user.companyId!, key, body.version); }

  @RequirePermission('settings:write')
  @Post(':key/install')
  @ApiOperation({ summary: 'Apply selected template modules to tenant drafts; never publishes' })
  install(@CurrentUser() user: RequestUser, @Param('key') key: string, @Body() body: { version?: number; acceptedPaths?: string[] }) { return this.templates.install(user.companyId!, key, body.version, user.id, body.acceptedPaths); }

  @RequirePermission('settings:write')
  @Post()
  @ApiOperation({ summary: 'Create a private tenant template package' })
  create(@CurrentUser() user: RequestUser, @Body() body: unknown) { return this.templates.createPrivate(user.companyId!, user.id, body); }
}
