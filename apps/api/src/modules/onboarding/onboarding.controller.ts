import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireAnyPermission } from '../../common/decorators/require-any-permission.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { OnboardingService } from './onboarding.service';
import { TenantConfigService } from './tenant-config.service';

class SaveProfileDto {
  @IsObject() profile!: Record<string, unknown>;
  @Type(() => Number) @IsInt() @Min(0) revision!: number;
}
class StepDto {
  @IsIn(['business', 'configuration', 'template', 'data', 'verification']) step!: string;
}
class SkipDto {
  @IsString() @MinLength(3) @MaxLength(300) reason!: string;
}
class ModuleDraftDto {
  @ValidateIf((_, v) => v !== null) @IsBoolean() enabled!: boolean | null;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) revision?: number;
}
class InstallTemplateDto {
  @Type(() => Number) @IsInt() @Min(1) templateVersion!: number;
  @Type(() => Number) @IsInt() @Min(0) expectedBaseVersion!: number;
  @IsOptional() @IsBoolean() confirmOverwrite?: boolean;
  @IsOptional() @IsBoolean() reinstall?: boolean;
}
class PublishDto {
  @Type(() => Number) @IsInt() @Min(0) expectedBaseVersion!: number;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
  @IsOptional() @IsBoolean() applyNumbering?: boolean;
}

/**
 * Guided tenant setup (E21). Not tied to a tenant module: onboarding is how the
 * modules get configured, so it must stay reachable whatever they are set to.
 * Reading needs company:read or onboarding:manage; every change needs onboarding:manage.
 */
@ApiTags('onboarding')
@ApiBearerAuth()
@Controller('onboarding')
export class OnboardingController {
  constructor(
    private readonly onboarding: OnboardingService,
    private readonly tenantConfig: TenantConfigService,
  ) {}

  @Get()
  @RequireAnyPermission('onboarding:manage', 'company:read')
  @ApiOperation({ summary: 'Onboarding session, progress and checklist (completion derived from data)' })
  status(@CurrentUser() user: RequestUser) {
    return this.onboarding.status(user);
  }

  @Put('profile')
  @RequirePermission('onboarding:manage')
  @ApiOperation({ summary: 'Save the business profile (step 1) with the revision last read' })
  saveProfile(@CurrentUser() user: RequestUser, @Body() body: SaveProfileDto) {
    return this.onboarding.saveProfile(user, body);
  }

  @Put('step')
  @RequirePermission('onboarding:manage')
  @ApiOperation({ summary: 'Remember the wizard step to resume at' })
  setStep(@CurrentUser() user: RequestUser, @Body() body: StepDto) {
    return this.onboarding.setStep(user, body.step);
  }

  @Post('tasks/:key/skip')
  @HttpCode(200)
  @RequirePermission('onboarding:manage')
  @ApiOperation({ summary: 'Skip an optional task, with a reason' })
  skip(@CurrentUser() user: RequestUser, @Param('key') key: string, @Body() body: SkipDto) {
    return this.onboarding.skipTask(user, key, body.reason);
  }

  @Delete('tasks/:key/skip')
  @RequirePermission('onboarding:manage')
  @ApiOperation({ summary: 'Undo a skip' })
  unskip(@CurrentUser() user: RequestUser, @Param('key') key: string) {
    return this.onboarding.unskipTask(user, key);
  }

  @Get('config')
  @RequireAnyPermission('onboarding:manage', 'company:read')
  @ApiOperation({ summary: 'Modules with draft and live state, and the draft preview' })
  config(@CurrentUser() user: RequestUser) {
    return this.tenantConfig.overview(user);
  }

  @Put('config/modules/:key')
  @RequirePermission('onboarding:manage')
  @ApiOperation({ summary: 'Turn a module on or off in the drafts (not live until published)' })
  setModule(@CurrentUser() user: RequestUser, @Param('key') key: string, @Body() body: ModuleDraftDto) {
    return this.tenantConfig.setModule(user, key, body);
  }

  @Post('config/preview')
  @HttpCode(200)
  @RequireAnyPermission('onboarding:manage', 'company:read')
  @ApiOperation({ summary: 'Compile the drafts: snapshot, diff and validation issues' })
  preview(@CurrentUser() user: RequestUser) {
    return this.tenantConfig.preview(user);
  }

  @Post('config/publish')
  @RequirePermission('onboarding:manage')
  @ApiOperation({ summary: 'Publish the drafts as a new config version' })
  publish(@CurrentUser() user: RequestUser, @Body() body: PublishDto) {
    return this.tenantConfig.publish(user, body);
  }

  @Get('templates')
  @RequireAnyPermission('onboarding:manage', 'company:read')
  @ApiOperation({ summary: 'Industry template gallery with installation state' })
  templates(@CurrentUser() user: RequestUser) {
    return this.tenantConfig.templates(user);
  }

  @Get('templates/:key/preview')
  @RequireAnyPermission('onboarding:manage', 'company:read')
  @ApiOperation({ summary: 'What installing a template would change; writes nothing' })
  previewTemplate(@CurrentUser() user: RequestUser, @Param('key') key: string) {
    return this.tenantConfig.previewTemplate(user, key);
  }

  @Post('templates/:key/install')
  @RequirePermission('onboarding:manage')
  @ApiOperation({ summary: 'Load a template into the drafts. Never publishes; conflicting drafts need confirmOverwrite' })
  install(@CurrentUser() user: RequestUser, @Param('key') key: string, @Body() body: InstallTemplateDto) {
    return this.tenantConfig.installTemplate(user, key, body);
  }

  @Get('verification')
  @RequireAnyPermission('onboarding:manage', 'company:read')
  @ApiOperation({ summary: 'Go-live checks, without recording anything' })
  checks(@CurrentUser() user: RequestUser) {
    return this.onboarding.checks(user);
  }

  @Post('verify')
  @HttpCode(200)
  @RequirePermission('onboarding:manage')
  @ApiOperation({ summary: 'Run the go-live checks and record the verification task' })
  verify(@CurrentUser() user: RequestUser) {
    return this.onboarding.verify(user);
  }

  @Post('complete')
  @HttpCode(200)
  @RequirePermission('onboarding:manage')
  @ApiOperation({ summary: 'Complete onboarding when every mandatory requirement passes' })
  complete(@CurrentUser() user: RequestUser) {
    return this.onboarding.complete(user);
  }
}
