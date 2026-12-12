import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { CustomerSubscriptionsService } from './customer-subscriptions.service';
import { CancelCustomerSubscriptionDto, SaveBillingPlanDto, SaveCustomerSubscriptionDto } from './dto/customer-subscription.dto';
import { RequiresPlanFeature } from '../../billing/decorators/requires-plan-feature.decorator';

/**
 * Customer subscriptions (accounting roadmap 7.2): reading needs accounting:read; subscriptions and billing them,
 * accounting:post; the plans and their prices, accounting:close.
 */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
// Advanced accounting: Starter and Growth. Reads stay open after a downgrade.
@RequiresPlanFeature('accounting_advanced')
@Controller('accounting')
export class CustomerSubscriptionsController {
  constructor(private readonly subscriptions: CustomerSubscriptionsService) {}

  @RequirePermission('accounting:read')
  @Get('billing-plans')
  @ApiOperation({ summary: 'The plans customers can subscribe to' })
  listPlans(@CurrentUser() user: RequestUser) {
    return this.subscriptions.listPlans(requireCompanyId(user));
  }

  @RequirePermission('accounting:close')
  @Post('billing-plans')
  @ApiOperation({ summary: 'Adds a plan: a price per day, week, month, quarter, half-year or year' })
  createPlan(@CurrentUser() user: RequestUser, @Body() dto: SaveBillingPlanDto) {
    return this.subscriptions.createPlan(user, requireCompanyId(user), dto);
  }

  @RequirePermission('accounting:close')
  @Patch('billing-plans/:id')
  @ApiOperation({ summary: 'Changes a plan; a new price applies from the next invoices' })
  updatePlan(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SaveBillingPlanDto) {
    return this.subscriptions.updatePlan(user, requireCompanyId(user), id, dto);
  }

  @RequirePermission('accounting:close')
  @Delete('billing-plans/:id')
  @ApiOperation({ summary: 'Deletes a plan no subscription has' })
  removePlan(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.subscriptions.removePlan(user, requireCompanyId(user), id);
  }

  @RequirePermission('accounting:read')
  @Get('subscriptions')
  @ApiOperation({ summary: "Customers' subscriptions, with the period each is invoiced for next" })
  list(@CurrentUser() user: RequestUser) {
    return this.subscriptions.list(requireCompanyId(user));
  }

  @RequirePermission('accounting:post')
  @Post('subscriptions/run')
  @ApiOperation({ summary: 'Invoices every period now due, as the nightly job does' })
  run(@CurrentUser() user: RequestUser) {
    return this.subscriptions.runDue(requireCompanyId(user), user);
  }

  @RequirePermission('accounting:post')
  @Post('subscriptions/periods/:periodId/retry')
  @ApiOperation({ summary: 'Bills a period again: one that failed, or whose invoice was voided' })
  retry(@CurrentUser() user: RequestUser, @Param('periodId', ParseUUIDPipe) periodId: string) {
    return this.subscriptions.retry(user, requireCompanyId(user), periodId);
  }

  @RequirePermission('accounting:read')
  @Get('subscriptions/:id')
  @ApiOperation({ summary: 'One subscription with its plans and the periods it has been through' })
  get(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.subscriptions.get(requireCompanyId(user), id);
  }

  @RequirePermission('accounting:post')
  @Post('subscriptions')
  @ApiOperation({ summary: 'Subscribes a customer to one or more plans from a first day' })
  create(@CurrentUser() user: RequestUser, @Body() dto: SaveCustomerSubscriptionDto) {
    return this.subscriptions.create(user, requireCompanyId(user), dto);
  }

  @RequirePermission('accounting:post')
  @Patch('subscriptions/:id')
  @ApiOperation({ summary: 'Changes a subscription (the whole of it is sent)' })
  update(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SaveCustomerSubscriptionDto) {
    return this.subscriptions.update(user, requireCompanyId(user), id, dto);
  }

  @RequirePermission('accounting:post')
  @Post('subscriptions/:id/pause')
  @ApiOperation({ summary: 'Pauses it: nothing is invoiced until it is resumed' })
  pause(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.subscriptions.pause(user, requireCompanyId(user), id);
  }

  @RequirePermission('accounting:post')
  @Post('subscriptions/:id/resume')
  @ApiOperation({ summary: 'Resumes it from the first period starting today or later' })
  resume(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.subscriptions.resume(user, requireCompanyId(user), id);
  }

  @RequirePermission('accounting:post')
  @Post('subscriptions/:id/cancel')
  @ApiOperation({ summary: 'Cancels it for good; its invoices stay' })
  cancel(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelCustomerSubscriptionDto) {
    return this.subscriptions.cancel(user, requireCompanyId(user), id, dto.reason);
  }

  @RequirePermission('accounting:post')
  @Delete('subscriptions/:id')
  @ApiOperation({ summary: 'Deletes one that has not been through billing yet' })
  remove(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.subscriptions.remove(user, requireCompanyId(user), id);
  }
}
