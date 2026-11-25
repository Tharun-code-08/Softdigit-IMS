import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { WebhookDeliveryStatus } from '@prisma/client';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsEnum, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { WebhooksService } from './webhooks.service';

export class CreateWebhookDto {
  @ApiProperty({ example: 'https://erp.example.com/hooks/softdigit' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  url!: string;

  @ApiProperty({ example: ['invoice.paid', 'stock.fell-below-minimum'] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @IsString({ each: true })
  events!: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  description?: string;
}

export class UpdateWebhookDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @IsNotEmpty() @MaxLength(2000) url?: string;
  @ApiPropertyOptional() @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @IsString({ each: true }) events?: string[];
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) description?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class WebhookDeliveriesQueryDto {
  @ApiPropertyOptional({ enum: WebhookDeliveryStatus }) @IsOptional() @IsEnum(WebhookDeliveryStatus) status?: WebhookDeliveryStatus;
}

/** B6.2b: the company's webhook endpoints and their delivery log. Managing them needs api:manage; an API key never can. */
@ApiTags('api-access')
@ApiBearerAuth()
@RequiresModule('api-access')
@Controller('api-access/webhooks')
@Throttle({ global: { ttl: 60_000, limit: 30 } })
export class WebhooksController {
  constructor(private readonly webhooks: WebhooksService) {}

  @RequirePermission('api:manage')
  @Get()
  @ApiOperation({ summary: "The company's webhook endpoints (never their secrets) and the events they can be sent" })
  list(@CurrentUser() user: RequestUser) {
    return this.webhooks.list(user);
  }

  @RequirePermission('api:manage')
  @Post()
  @ApiOperation({ summary: 'Add an endpoint; its signing secret is in the response only this once' })
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateWebhookDto) {
    return this.webhooks.create(user, dto);
  }

  @RequirePermission('api:manage')
  @Patch(':id')
  @ApiOperation({ summary: "Change an endpoint's address, events or description, or switch it on or off" })
  update(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateWebhookDto) {
    return this.webhooks.update(user, id, dto);
  }

  @RequirePermission('api:manage')
  @Post(':id/rotate-secret')
  @HttpCode(200)
  @ApiOperation({ summary: 'A new signing secret, shown this once; the old one stops at once' })
  rotate(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.webhooks.rotateSecret(user, id);
  }

  @RequirePermission('api:manage')
  @Delete(':id')
  @ApiOperation({ summary: 'Remove an endpoint and its delivery log' })
  remove(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.webhooks.remove(user, id);
  }

  @RequirePermission('api:manage')
  @Post(':id/test')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 10 } })
  @ApiOperation({ summary: 'Send a test event (webhook.ping) to the endpoint now' })
  test(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.webhooks.test(user, id);
  }

  @RequirePermission('api:manage')
  @Get(':id/deliveries')
  @ApiOperation({ summary: "The endpoint's latest 50 deliveries" })
  deliveries(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Query() query: WebhookDeliveriesQueryDto) {
    return this.webhooks.deliveries(user, id, query.status);
  }

  @RequirePermission('api:manage')
  @Post('deliveries/:deliveryId/retry')
  @HttpCode(200)
  @ApiOperation({ summary: 'Send a failed or dead delivery again' })
  retry(@CurrentUser() user: RequestUser, @Param('deliveryId', new ParseUUIDPipe()) deliveryId: string) {
    return this.webhooks.retry(user, deliveryId);
  }
}
