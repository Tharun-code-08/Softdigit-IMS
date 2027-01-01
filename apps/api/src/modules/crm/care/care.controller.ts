import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { ShopDto } from '../campaigns/campaigns.dto';
import { CrmFeature, CrmFeatureGuard } from '../setup/crm-feature.guard';
import { CareItemsDto, CareRuleDto, ComplaintChangeDto, ComplaintDto, ComplaintListDto, CustomerSearchDto, ItemDoneDto, ReferralDto } from './care.dto';
import { CareService } from './care.service';

const uuid = new ParseUUIDPipe();

/** After the sale (#1098): reminders, feedback, complaints and referrals. Switched on per company. */
@ApiTags('crm')
@ApiBearerAuth()
@RequiresModule('crm')
@UseGuards(CrmFeatureGuard)
@CrmFeature('care')
@Controller('crm')
export class CareController {
  constructor(private readonly care: CareService) {}

  @RequirePermission('crm_lead:manage')
  @Get('care/rules')
  rules(@CurrentUser() user: RequestUser) {
    return this.care.rules(user);
  }

  @RequirePermission('crm_lead:manage')
  @Post('care/rules')
  addRule(@CurrentUser() user: RequestUser, @Body() dto: CareRuleDto) {
    return this.care.addRule(user, dto);
  }

  @RequirePermission('crm_lead:manage')
  @Put('care/rules/:id')
  changeRule(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: CareRuleDto) {
    return this.care.changeRule(user, id, dto);
  }

  @RequirePermission('crm_lead:manage')
  @Delete('care/rules/:id')
  removeRule(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.care.removeRule(user, id);
  }

  @RequirePermission('crm_lead:read')
  @Get('care/items')
  items(@CurrentUser() user: RequestUser, @Query() { view }: CareItemsDto) {
    return this.care.items(user, view);
  }

  @RequirePermission('crm_lead:write')
  @Post('care/items/:id/done')
  @HttpCode(200)
  itemDone(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() { note }: ItemDoneDto) {
    return this.care.itemDone(user, id, note);
  }

  @RequirePermission('crm_lead:read')
  @Get('care/feedback')
  feedback(@CurrentUser() user: RequestUser) {
    return this.care.feedback(user);
  }

  @RequirePermission('crm_lead:write')
  @Get('care/customers')
  customers(@CurrentUser() user: RequestUser, @Query() { q, shopId }: CustomerSearchDto) {
    return this.care.customers(user, q, shopId);
  }

  @RequirePermission('crm_lead:write')
  @Get('care/people')
  people(@CurrentUser() user: RequestUser, @Query() { shopId }: ShopDto) {
    return this.care.people(user, shopId);
  }

  @RequirePermission('crm_lead:read')
  @Get('complaints')
  complaints(@CurrentUser() user: RequestUser, @Query() { chatId }: ComplaintListDto) {
    return this.care.complaints(user, chatId);
  }

  @RequirePermission('crm_lead:write')
  @Post('complaints')
  addComplaint(@CurrentUser() user: RequestUser, @Body() dto: ComplaintDto) {
    return this.care.addComplaint(user, dto);
  }

  @RequirePermission('crm_lead:write')
  @Patch('complaints/:id')
  changeComplaint(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: ComplaintChangeDto) {
    return this.care.changeComplaint(user, id, dto);
  }

  @RequirePermission('crm_lead:manage')
  @Get('referrals')
  referrals(@CurrentUser() user: RequestUser) {
    return this.care.referrals(user);
  }

  @RequirePermission('crm_lead:read')
  @Get('leads/:id/referral')
  referral(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.care.referralOf(user, id);
  }

  @RequirePermission('crm_lead:write')
  @Put('leads/:id/referral')
  setReferral(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() { customerId }: ReferralDto) {
    return this.care.setReferral(user, id, customerId);
  }
}
