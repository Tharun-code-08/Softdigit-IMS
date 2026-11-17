import { Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { DocumentEmailStatus } from '@prisma/client';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import type { RequestUser } from '../../common/types/request-user';
import { EmailLogService } from './email-log.service';

export class EmailLogQueryDto {
  @IsOptional()
  @IsEnum(DocumentEmailStatus)
  status?: DocumentEmailStatus;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}

/** Admin -> Email log (B1.5): org admins, like the email sender settings. */
@ApiTags('settings')
@ApiBearerAuth()
@RequiresModule('settings')
@UseGuards(RolesGuard)
@RequirePermission('audit_log:read')
@Controller('settings/email-log')
export class EmailLogController {
  constructor(private readonly emailLog: EmailLogService) {}

  @Get()
  list(@CurrentUser() user: RequestUser, @Query() query: EmailLogQueryDto) {
    return this.emailLog.list(user, query);
  }

  @RequirePermission('settings:write')
  @Post('test')
  sendTest(@CurrentUser() user: RequestUser) {
    return this.emailLog.sendTest(user);
  }
}
