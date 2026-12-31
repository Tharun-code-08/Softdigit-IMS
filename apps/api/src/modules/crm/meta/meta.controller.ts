import { Body, Controller, Delete, Get, Header, Headers, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, type RawBodyRequest, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsNotEmpty, IsString, IsUUID, MaxLength, ValidateIf } from 'class-validator';
import type { Request } from 'express';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { Public } from '../../../common/decorators/public.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { SkipEnvelope } from '../../../common/decorators/skip-envelope.decorator';
import { SystemAccess } from '../../../common/decorators/system-access.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { CrmFeature, CrmFeatureGuard } from '../setup/crm-feature.guard';
import { MetaPagesService } from './meta-pages.service';
import { MetaWebhookService } from './meta-webhook.service';

export class MetaConnectDto {
  @ApiProperty({ description: "The one-time code of Meta's sign-in" }) @IsString() @IsNotEmpty() @MaxLength(2000) code!: string;
}

export class MetaLinkDto {
  @ApiProperty({ nullable: true }) @ValidateIf((dto: MetaLinkDto) => dto.formId !== null) @IsUUID() formId!: string | null;
}

const uuid = new ParseUUIDPipe();

/** The company's Facebook Pages whose lead forms feed the CRM (#1092). */
@ApiTags('crm')
@ApiBearerAuth()
@RequiresModule('crm')
@UseGuards(CrmFeatureGuard)
@CrmFeature('metaLeads')
@Controller('crm/meta-pages')
export class MetaPagesController {
  constructor(private readonly pages: MetaPagesService) {}

  @RequirePermission('crm_config:write')
  @Get()
  list(@CurrentUser() user: RequestUser) {
    return this.pages.list(user);
  }

  @RequirePermission('crm_config:write')
  @Post('connect')
  @HttpCode(200)
  connect(@CurrentUser() user: RequestUser, @Body() dto: MetaConnectDto) {
    return this.pages.connect(user, dto.code);
  }

  @RequirePermission('crm_config:write')
  @Put(':id')
  link(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: MetaLinkDto) {
    return this.pages.link(user, id, dto.formId);
  }

  @RequirePermission('crm_config:write')
  @Delete(':id')
  remove(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.pages.remove(user, id);
  }
}

/** Where Meta reports new leads. No sign-in: every call is signed with the app's secret. */
@ApiTags('public')
@Controller('public/crm/meta')
export class PublicMetaController {
  constructor(private readonly webhook: MetaWebhookService) {}

  @Public()
  @SkipEnvelope()
  @Get('webhook')
  @Header('Content-Type', 'text/plain; charset=utf-8')
  @ApiOperation({ summary: "Meta's check of the lead ads webhook address" })
  verify(@Query('hub.mode') mode?: string, @Query('hub.verify_token') token?: string, @Query('hub.challenge') challenge?: string) {
    return this.webhook.verify(mode, token, challenge);
  }

  @Public()
  @SystemAccess('Meta tells of a new lead; the Page it came in on names the company')
  @Post('webhook')
  @HttpCode(200)
  // Meta sends from few addresses, each call signed: the usual limit for one caller would lose leads.
  @Throttle({ global: { limit: 3000, ttl: 60_000 } })
  @ApiOperation({ summary: 'Lead ads webhook (signed)' })
  async receive(@Req() req: RawBodyRequest<Request>, @Headers('x-hub-signature-256') signature?: string) {
    await this.webhook.receive(req.rawBody, signature);
    return { received: true };
  }
}
