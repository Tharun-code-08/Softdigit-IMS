import { Body, Controller, Delete, Get, Param, ParseEnumPipe, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { GST_COMPONENTS, type GstComponent } from '../../../common/utils/gst-engine';
import { ListProductTaxDto, UpdateProductTaxDto } from '../../products/dto/product-tax.dto';
import { ProductTaxService } from '../../products/product-tax.service';
import { ListPartyTaxDto, UpdatePartyTaxIdentityDto } from '../gsp/party-tax-identity.dto';
import { PartyTaxIdentityService } from '../gsp/party-tax-identity.service';
import { REGISTRATION_TYPES, TaxMastersService } from './tax-masters.service';
import { TaxResolverService } from './tax-resolver.service';
import { RULE_PARTY, RULE_SUPPLY, TAX_KINDS, type TaxKind } from '../../../common/tax/tax-rule-match';

export class RegistrationDto {
  @ApiProperty({ example: '29AAACW1234K1Z5' })
  @IsString()
  @MaxLength(15)
  gstin!: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) legalName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) tradeName?: string;
  @ApiPropertyOptional({ enum: REGISTRATION_TYPES }) @IsOptional() @IsIn(REGISTRATION_TYPES) registrationType?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) address?: string;
  @ApiPropertyOptional({ description: "The place of business's city (the seller's on e-invoices)" }) @IsOptional() @IsString() @MaxLength(100) location?: string;
  @ApiPropertyOptional({ example: '560001' }) @IsOptional() @IsString() @MaxLength(6) pincode?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isDefault?: boolean;
}

export class UpdateRegistrationDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) legalName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) tradeName?: string;
  @ApiPropertyOptional({ enum: REGISTRATION_TYPES }) @IsOptional() @IsIn(REGISTRATION_TYPES) registrationType?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) address?: string;
  @ApiPropertyOptional({ description: "The place of business's city (the seller's on e-invoices)" }) @IsOptional() @IsString() @MaxLength(100) location?: string;
  @ApiPropertyOptional({ example: '560001' }) @IsOptional() @IsString() @MaxLength(6) pincode?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isDefault?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class ShopRegistrationDto {
  @ApiPropertyOptional({ nullable: true, description: 'Null unlinks the shop' })
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  gstRegistrationId!: string | null;
}

export class ItemTaxTemplateDto {
  @ApiProperty({ example: 'GST 3% (gold)' }) @IsString() @IsNotEmpty() @MaxLength(100) name!: string;
  @ApiProperty({ example: 3 }) @IsNumber({ maxDecimalPlaces: 4 }) gstRate!: number;
  @ApiPropertyOptional({ example: 12 }) @IsOptional() @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) @Max(400) cessRate?: number;
  @ApiPropertyOptional({ example: 4.17 }) @IsOptional() @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) cessPerUnit?: number;
}

export class UpdateItemTaxTemplateDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @IsNotEmpty() @MaxLength(100) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber({ maxDecimalPlaces: 4 }) gstRate?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) @Max(400) cessRate?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) cessPerUnit?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class HsnDto {
  @ApiProperty({ example: '7113' }) @IsString() @MaxLength(12) code!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) description?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() itemTaxTemplateId?: string | null;
}

export class UpdateHsnDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) description?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() itemTaxTemplateId?: string | null;
}

export class CategoryDto {
  @ApiProperty({ example: 'Export' }) @IsString() @IsNotEmpty() @MaxLength(100) name!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) description?: string;
}

export class TemplateComponentDto {
  @ApiProperty({ enum: GST_COMPONENTS }) @IsIn(GST_COMPONENTS) component!: GstComponent;
  @ApiProperty() @IsUUID() accountId!: string;
}

export class TemplateDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(100) name!: string;
  @ApiProperty({ enum: TAX_KINDS }) @IsIn(TAX_KINDS) kind!: TaxKind;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() taxCategoryId?: string | null;
  @ApiProperty({ type: [TemplateComponentDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(4)
  @ValidateNested({ each: true })
  @Type(() => TemplateComponentDto)
  components!: TemplateComponentDto[];
}

export class UpdateTemplateDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @IsNotEmpty() @MaxLength(100) name?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() taxCategoryId?: string | null;
  @ApiPropertyOptional({ type: [TemplateComponentDto] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(4)
  @ValidateNested({ each: true })
  @Type(() => TemplateComponentDto)
  components?: TemplateComponentDto[];
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class RuleDto {
  @ApiProperty({ enum: TAX_KINDS }) @IsIn(TAX_KINDS) kind!: TaxKind;
  @ApiProperty({ example: 10, description: 'Lower runs first' }) @IsInt() @Min(0) @Max(10000) priority!: number;
  @ApiPropertyOptional({ enum: RULE_SUPPLY }) @IsOptional() @IsIn(RULE_SUPPLY) supply?: string;
  @ApiPropertyOptional({ enum: RULE_PARTY }) @IsOptional() @IsIn(RULE_PARTY) partyRegistered?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() gstRegistrationId?: string | null;
  @ApiPropertyOptional({ nullable: true, example: '33' }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(2) partyStateCode?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() taxCategoryId?: string | null;
  @ApiProperty() @IsUUID() taxTemplateId!: string;
}

export class UpdateRuleDto extends RuleDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class PreviewLineDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() productId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(12) hsnCode?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) description?: string;
  @ApiProperty() @IsNumber({ maxDecimalPlaces: 4 }) @Min(0.0001) quantity!: number;
  @ApiProperty() @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) unitPrice!: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) discountAmount?: number;
  @ApiPropertyOptional({ description: 'Overrides the HSN or product rate' }) @IsOptional() @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) @Max(100) gstRate?: number;
}

export class PreviewDto {
  @ApiProperty({ enum: TAX_KINDS }) @IsIn(TAX_KINDS) kind!: TaxKind;
  @ApiProperty() @IsUUID() shopId!: string;
  @ApiPropertyOptional({ description: 'Customer (sales) or supplier (purchase)' }) @IsOptional() @IsUUID() partyId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(15) partyGstin?: string;
  @ApiPropertyOptional({ example: '27' }) @IsOptional() @IsString() @MaxLength(2) partyStateCode?: string;
  @ApiProperty({ type: [PreviewLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => PreviewLineDto)
  lines!: PreviewLineDto[];
}

const PARTY_TYPES = { customers: 'customers', suppliers: 'suppliers' } as const;

/** GST masters: reading needs compliance:read; changing them needs compliance:write. */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('compliance')
@Controller('accounting/tax')
export class TaxController {
  constructor(
    private readonly masters: TaxMastersService,
    private readonly resolver: TaxResolverService,
    private readonly productTax: ProductTaxService,
    private readonly partyTax: PartyTaxIdentityService,
  ) {}

  @RequirePermission('compliance:read')
  @Get()
  @ApiOperation({ summary: 'Every GST master: registrations and shops, rates, HSN codes, categories, templates and rules' })
  overview(@CurrentUser() user: RequestUser) {
    return this.masters.overview(requireCompanyId(user));
  }

  @RequirePermission('compliance:read')
  @Get('product-tax')
  @ApiOperation({ summary: 'Products with their HSN code, GST rate and tax preference (filter: no HSN code yet)' })
  productTaxList(@CurrentUser() user: RequestUser, @Query() query: ListProductTaxDto) {
    return this.productTax.list(user, query);
  }

  @RequirePermission('compliance:write')
  @Patch('product-tax/:id')
  @ApiOperation({ summary: "Change a product's HSN code, GST rate or tax preference" })
  productTaxUpdate(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateProductTaxDto) {
    return this.productTax.update(user, id, dto);
  }

  @RequirePermission('compliance:read')
  @Get('parties')
  @ApiOperation({ summary: "Customers and suppliers with their GSTIN, PAN and (suppliers) TDS section; filter: no GSTIN yet, or a GSTIN with a problem" })
  partyTaxList(@CurrentUser() user: RequestUser, @Query() query: ListPartyTaxDto) {
    return this.partyTax.list(user, query);
  }

  @RequirePermission('compliance:write')
  @Patch('parties/:type/:id/tax-identity')
  @ApiOperation({ summary: "Change a customer's or supplier's GSTIN and PAN, and a supplier's TDS section" })
  partyTaxUpdate(
    @CurrentUser() user: RequestUser,
    @Param('type', new ParseEnumPipe(PARTY_TYPES)) type: keyof typeof PARTY_TYPES,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdatePartyTaxIdentityDto,
  ) {
    return this.partyTax.update(user, type, id, dto);
  }

  @RequirePermission('compliance:write')
  @Post('seed-defaults')
  @ApiOperation({ summary: 'Start the GST masters with defaults (safe to run again)' })
  seed(@CurrentUser() user: RequestUser) {
    return this.masters.seedDefaults(user, requireCompanyId(user));
  }

  @RequirePermission('compliance:read')
  @Post('preview')
  @ApiOperation({ summary: 'How a would-be document is taxed: registration, supply, template, each line’s GST and cess' })
  preview(@CurrentUser() user: RequestUser, @Body() dto: PreviewDto) {
    return this.resolver.preview(user, requireCompanyId(user), dto);
  }

  @RequirePermission('compliance:write')
  @Post('registrations')
  @ApiOperation({ summary: 'Add a GSTIN of the company' })
  createRegistration(@CurrentUser() user: RequestUser, @Body() dto: RegistrationDto) {
    return this.masters.createRegistration(user, requireCompanyId(user), dto);
  }

  @RequirePermission('compliance:write')
  @Patch('registrations/:id')
  @ApiOperation({ summary: 'Change a GST registration (not its GSTIN)' })
  updateRegistration(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateRegistrationDto) {
    return this.masters.updateRegistration(user, requireCompanyId(user), id, dto);
  }

  @RequirePermission('compliance:write')
  @Patch('shops/:shopId/registration')
  @ApiOperation({ summary: 'The GST registration a shop sells under' })
  setShopRegistration(@CurrentUser() user: RequestUser, @Param('shopId', new ParseUUIDPipe()) shopId: string, @Body() dto: ShopRegistrationDto) {
    return this.masters.setShopRegistration(user, requireCompanyId(user), shopId, dto.gstRegistrationId);
  }

  @RequirePermission('compliance:write')
  @Post('item-tax-templates')
  @ApiOperation({ summary: 'Add a GST rate (with cess)' })
  createItemTaxTemplate(@CurrentUser() user: RequestUser, @Body() dto: ItemTaxTemplateDto) {
    return this.masters.createItemTaxTemplate(user, requireCompanyId(user), dto);
  }

  @RequirePermission('compliance:write')
  @Patch('item-tax-templates/:id')
  @ApiOperation({ summary: 'Change a GST rate' })
  updateItemTaxTemplate(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateItemTaxTemplateDto) {
    return this.masters.updateItemTaxTemplate(user, requireCompanyId(user), id, dto);
  }

  @RequirePermission('compliance:write')
  @Post('hsn-codes')
  @ApiOperation({ summary: 'Add an HSN or SAC code and its rate' })
  createHsn(@CurrentUser() user: RequestUser, @Body() dto: HsnDto) {
    return this.masters.createHsn(user, requireCompanyId(user), dto);
  }

  @RequirePermission('compliance:write')
  @Post('hsn-codes/import-from-products')
  @ApiOperation({ summary: "Add the products' HSN codes, each with its products' rate" })
  importHsn(@CurrentUser() user: RequestUser) {
    return this.masters.importHsnFromProducts(user, requireCompanyId(user));
  }

  @RequirePermission('compliance:write')
  @Patch('hsn-codes/:id')
  @ApiOperation({ summary: 'Change an HSN or SAC code’s description or rate' })
  updateHsn(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateHsnDto) {
    return this.masters.updateHsn(user, requireCompanyId(user), id, dto);
  }

  @RequirePermission('compliance:write')
  @Delete('hsn-codes/:id')
  @ApiOperation({ summary: 'Remove an HSN or SAC code from the list' })
  deleteHsn(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.masters.deleteHsn(user, requireCompanyId(user), id);
  }

  @RequirePermission('compliance:write')
  @Post('categories')
  @ApiOperation({ summary: 'Add a tax category' })
  createCategory(@CurrentUser() user: RequestUser, @Body() dto: CategoryDto) {
    return this.masters.createCategory(user, requireCompanyId(user), dto);
  }

  @RequirePermission('compliance:write')
  @Post('templates')
  @ApiOperation({ summary: 'Add a sales or purchase tax template' })
  createTemplate(@CurrentUser() user: RequestUser, @Body() dto: TemplateDto) {
    return this.masters.createTemplate(user, requireCompanyId(user), dto);
  }

  @RequirePermission('compliance:write')
  @Patch('templates/:id')
  @ApiOperation({ summary: 'Change a tax template (its components replace the old ones)' })
  updateTemplate(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateTemplateDto) {
    return this.masters.updateTemplate(user, requireCompanyId(user), id, dto);
  }

  @RequirePermission('compliance:write')
  @Post('rules')
  @ApiOperation({ summary: 'Add a tax rule' })
  createRule(@CurrentUser() user: RequestUser, @Body() dto: RuleDto) {
    return this.masters.createRule(user, requireCompanyId(user), dto);
  }

  @RequirePermission('compliance:write')
  @Patch('rules/:id')
  @ApiOperation({ summary: 'Change a tax rule' })
  updateRule(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateRuleDto) {
    return this.masters.updateRule(user, requireCompanyId(user), id, dto);
  }

  @RequirePermission('compliance:write')
  @Delete('rules/:id')
  @ApiOperation({ summary: 'Remove a tax rule' })
  deleteRule(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.masters.deleteRule(user, requireCompanyId(user), id);
  }
}
