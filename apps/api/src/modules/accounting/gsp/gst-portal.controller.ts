import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { EinvoiceDocumentType, EinvoiceStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { EinvoiceService } from './einvoice.service';
import { IRN_CANCEL_REASONS, type IrnCancelReason } from './gst-portal.provider';
import { GstPortalService } from './gst-portal.service';
import { PARTY_GSTIN_CHECK_LIMIT, PARTY_GSTIN_ON_DEMAND_LIMIT, PartyGstinsService } from './party-gstins.service';
import { RequiresPlanFeature } from '../../billing/decorators/requires-plan-feature.decorator';

const CANCEL_REASONS = Object.keys(IRN_CANCEL_REASONS) as IrnCancelReason[];

export class GspCredentialsDto {
  @ApiProperty({ example: 'MOCK', description: 'The provider (GSP), one of those on offer' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  provider!: string;

  @ApiProperty({ description: "The GSTIN's API user name at the provider" })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  username!: string;

  @ApiProperty({ description: 'Kept in the secret vault; never returned' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  password!: string;
}

export class GstinLookupDto {
  @ApiProperty({ example: '29AAACW1234K1Z5' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(15)
  gstin!: string;

  @ApiPropertyOptional({ description: 'Ask the portal again even if it was checked this week' })
  @IsOptional()
  @IsBoolean()
  refresh?: boolean;
}

export class EinvoicingDto {
  @ApiProperty()
  @IsBoolean()
  enabled!: boolean;
}

export class GspRequestsQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() registrationId?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) take?: number;
}

export class PartyGstinsQueryDto {
  @ApiPropertyOptional({ enum: ['problems', 'unchecked', 'all'], description: 'problems: cancelled, suspended, inactive or not a valid GSTIN; unchecked: never checked or checked over a week ago' })
  @IsOptional()
  @IsIn(['problems', 'unchecked', 'all'])
  filter?: 'problems' | 'unchecked' | 'all';
}

export class PartyGstinsCheckDto {
  @ApiPropertyOptional({ description: `Most GSTINs to check now (default ${PARTY_GSTIN_ON_DEMAND_LIMIT}, up to ${PARTY_GSTIN_CHECK_LIMIT})` })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(PARTY_GSTIN_CHECK_LIMIT)
  limit?: number;
}

export class GspUsageQueryDto {
  @ApiPropertyOptional({ description: 'Days back from today (1-365, default 30)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  days?: number;
}

export class EinvoiceListQueryDto {
  @ApiPropertyOptional({ enum: EinvoiceStatus }) @IsOptional() @IsEnum(EinvoiceStatus) status?: EinvoiceStatus;
  @ApiPropertyOptional({ enum: EinvoiceDocumentType }) @IsOptional() @IsEnum(EinvoiceDocumentType) documentType?: EinvoiceDocumentType;
  @ApiPropertyOptional() @IsOptional() @IsUUID() registrationId?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) take?: number;
}

export class GenerateEinvoiceDto {
  @ApiProperty({ enum: EinvoiceDocumentType })
  @IsEnum(EinvoiceDocumentType)
  documentType!: EinvoiceDocumentType;

  @ApiProperty()
  @IsUUID()
  documentId!: string;
}

export class CancelEinvoiceDto {
  @ApiProperty({ enum: CANCEL_REASONS })
  @IsIn(CANCEL_REASONS)
  reason!: IrnCancelReason;

  @ApiProperty({ example: 'Wrong rate on line 2' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  remark!: string;
}

/** The GST portal per GSTIN: provider credentials and e-invoicing. Reading needs compliance:read; changing it, compliance:write. */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('compliance')
@Controller('accounting/gst-portal')
export class GstPortalController {
  constructor(
    private readonly portal: GstPortalService,
    private readonly parties: PartyGstinsService,
  ) {}

  @RequirePermission('compliance:read')
  @Get()
  @ApiOperation({ summary: "The providers on offer and each GSTIN's portal set-up, what it lacks for e-invoicing, and its e-invoices by status" })
  overview(@CurrentUser() user: RequestUser) {
    return this.portal.overview(requireCompanyId(user));
  }

  @RequirePermission('shop:write')
  @Post('gstin/lookup')
  @HttpCode(200)
  @ApiOperation({ summary: "A taxpayer's details by GSTIN from the GST portal (cached for a week): names, status, registration, principal place" })
  lookupGstin(@CurrentUser() user: RequestUser, @Body() dto: GstinLookupDto) {
    return this.portal.lookupGstin(requireCompanyId(user), dto.gstin, { refresh: dto.refresh });
  }

  @RequirePermission('compliance:read')
  @Get('requests')
  @ApiOperation({ summary: 'Calls made to the provider, newest first' })
  requests(@CurrentUser() user: RequestUser, @Query() query: GspRequestsQueryDto) {
    return this.portal.requests(requireCompanyId(user), query);
  }

  @RequirePermission('compliance:read')
  @Get('party-gstins')
  @ApiOperation({ summary: "Every customer's and supplier's GSTIN with its status from the last portal check, and counts by status" })
  partyGstins(@CurrentUser() user: RequestUser, @Query() query: PartyGstinsQueryDto) {
    return this.parties.report(requireCompanyId(user), query.filter ?? 'all');
  }

  @RequirePermission('compliance:write')
  @Post('party-gstins/check')
  @HttpCode(200)
  @ApiOperation({ summary: 'Check on the GST portal the party GSTINs never checked or checked over a week ago (as the nightly run does)' })
  checkPartyGstins(@CurrentUser() user: RequestUser, @Body() dto: PartyGstinsCheckDto) {
    return this.parties.checkDue(requireCompanyId(user), { limit: dto.limit });
  }

  @RequirePermission('compliance:read')
  @Get('usage')
  @ApiOperation({ summary: 'GST portal calls over the last days: by operation, by day, by GSTIN, and the latest failures' })
  usage(@CurrentUser() user: RequestUser, @Query() query: GspUsageQueryDto) {
    return this.parties.usage(requireCompanyId(user), query.days ?? 30);
  }

  @RequirePermission('compliance:write')
  @Put('registrations/:id/credentials')
  @ApiOperation({ summary: "Save a GSTIN's provider credentials once the provider accepts them (the password goes to the secret vault)" })
  saveCredentials(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: GspCredentialsDto) {
    return this.portal.saveCredentials(user, requireCompanyId(user), id, dto);
  }

  @RequirePermission('compliance:write')
  @Post('registrations/:id/verify')
  @HttpCode(200)
  @ApiOperation({ summary: 'Sign in again with the saved credentials' })
  verify(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.portal.verify(user, requireCompanyId(user), id);
  }

  @RequirePermission('compliance:write')
  @Delete('registrations/:id/credentials')
  @ApiOperation({ summary: "Forget a GSTIN's credentials and switch its e-invoicing off" })
  removeCredentials(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.portal.removeCredentials(user, requireCompanyId(user), id);
  }

  @RequirePermission('compliance:write')
  @Patch('registrations/:id/ewaybills')
  @ApiOperation({ summary: 'Generate e-way bills through the provider (once the credentials verify), or stop' })
  setEwaybills(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: EinvoicingDto) {
    return this.portal.setEwaybills(user, requireCompanyId(user), id, dto.enabled);
  }

  @RequirePermission('compliance:write')
  @RequiresPlanFeature('accounting_advanced')
  @Patch('registrations/:id/einvoicing')
  @ApiOperation({ summary: 'Switch e-invoicing on (once the credentials verify and the seller details are complete) or off' })
  setEinvoicing(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: EinvoicingDto) {
    return this.portal.setEinvoicing(user, requireCompanyId(user), id, dto.enabled);
  }
}

/** E-invoices (IRNs): reading needs compliance:read; asking for one again or cancelling one, compliance:write. */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('compliance')
// Plus only: e-invoicing. The portal set-up itself stays open, since e-way bills use its credentials.
@RequiresPlanFeature('accounting_advanced')
@Controller('accounting/einvoices')
export class EinvoicesController {
  constructor(private readonly einvoices: EinvoiceService) {}

  @RequirePermission('compliance:read')
  @Get()
  @ApiOperation({ summary: 'E-invoices, newest request first' })
  list(@CurrentUser() user: RequestUser, @Query() query: EinvoiceListQueryDto) {
    return this.einvoices.list(requireCompanyId(user), query);
  }

  @RequirePermission('compliance:read')
  @Get(':id')
  @ApiOperation({ summary: 'One e-invoice, with its signed QR code' })
  get(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.einvoices.get(requireCompanyId(user), id);
  }

  @RequirePermission('compliance:write')
  @Post('generate')
  @ApiOperation({ summary: "Ask for a document's e-invoice: one it never had, a failed one again, or one whose request seems lost" })
  generate(@CurrentUser() user: RequestUser, @Body() dto: GenerateEinvoiceDto) {
    return this.einvoices.generate(user, requireCompanyId(user), dto);
  }

  @RequirePermission('compliance:write')
  @Post(':id/cancel')
  @HttpCode(200)
  @ApiOperation({ summary: 'Cancel an IRN at the portal (within 24 hours of its acknowledgement)' })
  cancel(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: CancelEinvoiceDto) {
    return this.einvoices.cancel(user, requireCompanyId(user), id, dto);
  }
}
