import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsDateString, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { SYSTEM_PERMISSIONS } from '../../common/auth/permission-catalog';
import { RequireStepUp } from '../../common/auth/step-up';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { API_KEY_DENIED_PERMISSIONS, API_KEY_LIMIT, API_KEY_MAX_DAYS, ApiKeysService, grantablePermissions } from './api-keys.service';

export class CreateApiKeyDto {
  @ApiProperty({ example: 'Warehouse scanner sync' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name!: string;

  @ApiProperty({ example: ['product:read', 'goods_receipt:read'], description: 'Permissions the key may use; each must be one you hold' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(80)
  @IsString({ each: true })
  permissions!: string[];

  @ApiPropertyOptional({ description: `When the key stops working (at most ${API_KEY_MAX_DAYS} days ahead); none means until revoked` })
  @IsOptional()
  @IsDateString()
  expiresAt?: string;
}

/** B6.2a: the company's API keys. Managing them needs api:manage; an API key itself can never manage keys. */
@ApiTags('api-access')
@ApiBearerAuth()
@RequiresModule('api-access')
@Controller('api-access/keys')
@Throttle({ global: { ttl: 60_000, limit: 30 } })
export class ApiKeysController {
  constructor(private readonly keys: ApiKeysService) {}

  @RequirePermission('api:manage')
  @Get()
  @ApiOperation({ summary: "The company's API keys (never the keys themselves), and the permissions you may give a new one" })
  async list(@CurrentUser() user: RequestUser) {
    return {
      keys: await this.keys.list(user),
      grantable: grantablePermissions(user, SYSTEM_PERMISSIONS),
      denied: API_KEY_DENIED_PERMISSIONS,
      limit: API_KEY_LIMIT,
      maxDays: API_KEY_MAX_DAYS,
    };
  }

  // A key outlives the sign-in that made it, and a changed password.
  @RequirePermission('api:manage')
  @RequireStepUp()
  @Post()
  @ApiOperation({ summary: 'Create an API key acting as you with the chosen permissions; the key is in the response only this once' })
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateApiKeyDto) {
    return this.keys.create(user, dto);
  }

  @RequirePermission('api:manage')
  @Post(':id/revoke')
  @HttpCode(200)
  @ApiOperation({ summary: 'Revoke an API key: it stops working at once' })
  revoke(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.keys.revoke(user, id);
  }
}
