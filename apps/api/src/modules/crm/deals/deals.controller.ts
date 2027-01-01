import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { SaveKey } from '../../../common/decorators/save-key.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { CrmFeature, CrmFeatureGuard } from '../setup/crm-feature.guard';
import { DealPricesService } from './deal-prices.service';
import { DealQuotationsService } from './deal-quotations.service';
import { ChangeDealDto, CreateDealDto, DealContactDto, DealFilterDto, DealListDto, DealPricesDto, GiveDealDto, MoveDealDto, QuoteDealDto } from './deals.dto';
import { DealsService } from './deals.service';

const uuid = new ParseUUIDPipe();

/** Deals (#1094). Who reaches which deal is decided in `access/crm-access.ts`, as for leads. */
@ApiTags('crm')
@ApiBearerAuth()
@RequiresModule('crm')
@UseGuards(CrmFeatureGuard)
@CrmFeature('deals')
@Controller('crm')
export class DealsController {
  constructor(
    private readonly deals: DealsService,
    private readonly quotations: DealQuotationsService,
    private readonly prices: DealPricesService,
  ) {}

  /** Needs quotations switched on too, which the service checks: a route has one feature. */
  @RequirePermission('crm_lead:quote')
  @Post('deals/:id/quotations')
  quote(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: QuoteDealDto) {
    return this.quotations.make(user, id, dto);
  }

  @RequirePermission('crm_lead:quote')
  @Post('deals/:id/quotations/:quotationId/send')
  @HttpCode(200)
  send(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Param('quotationId', uuid) quotationId: string) {
    return this.quotations.send(user, id, quotationId);
  }

  @RequirePermission('crm_lead:read')
  @Get('deals')
  list(@CurrentUser() user: RequestUser, @Query() query: DealListDto) {
    return this.deals.list(user, query);
  }

  @RequirePermission('crm_lead:read')
  @Get('deals/board')
  board(@CurrentUser() user: RequestUser, @Query() query: DealFilterDto) {
    return this.deals.board(user, query);
  }

  @RequirePermission('crm_lead:read')
  @Post('deals/prices')
  @HttpCode(200)
  @ApiOperation({ summary: 'What the price lists ask for these products, for this person' })
  pricesOf(@CurrentUser() user: RequestUser, @Body() dto: DealPricesDto) {
    return this.prices.forForm(user, dto);
  }

  @RequirePermission('crm_lead:read')
  @Get('deals/:id')
  get(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.deals.get(user, id);
  }

  @RequirePermission('crm_lead:read')
  @Get('leads/:id/deals')
  ofLead(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.deals.ofLead(user, id);
  }

  @RequirePermission('crm_lead:write')
  @Post('leads/:id/deals')
  create(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: CreateDealDto, @SaveKey() key?: string) {
    return this.deals.create(user, id, dto, key);
  }

  @RequirePermission('crm_lead:write')
  @Patch('deals/:id')
  change(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: ChangeDealDto) {
    return this.deals.change(user, id, dto);
  }

  @RequirePermission('crm_lead:write')
  @Post('deals/:id/stage')
  @HttpCode(200)
  move(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: MoveDealDto, @SaveKey() key?: string) {
    return this.deals.move(user, id, dto, key);
  }

  @RequirePermission('crm_lead:write')
  @Post('deals/:id/owner')
  @HttpCode(200)
  give(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() { ownerId }: GiveDealDto) {
    return this.deals.give(user, id, ownerId);
  }

  /** What a person of the customer has to say in the deal. Also for its main contact. */
  @RequirePermission('crm_lead:write')
  @Put('deals/:id/contacts/:contactId')
  setContact(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Param('contactId', uuid) contactId: string, @Body() { role }: DealContactDto) {
    return this.deals.setContact(user, id, contactId, role);
  }

  @RequirePermission('crm_lead:write')
  @Delete('deals/:id/contacts/:contactId')
  removeContact(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Param('contactId', uuid) contactId: string) {
    return this.deals.removeContact(user, id, contactId);
  }
}
