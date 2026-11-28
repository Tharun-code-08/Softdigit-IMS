import { RequireStepUp } from '../../../common/auth/step-up';
import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { AllocatePaymentEntryDto, CreatePaymentEntryDto, ListPaymentEntriesDto, OutstandingQueryDto, ReasonDto } from './payment-entry.dto';
import { PaymentEntryService } from './payment-entry.service';
import { TrialDocumentCap } from '../../billing/decorators/trial-document-cap.decorator';

/** Reading needs accounting:read; recording, allocating, unreconciling and cancelling need accounting:post. */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
@Controller('accounting/payment-entries')
export class PaymentEntriesController {
  constructor(private readonly entries: PaymentEntryService) {}

  @RequirePermission('accounting:read')
  @Get()
  @ApiOperation({ summary: 'Payment entries, newest first, with what is allocated and left' })
  list(@CurrentUser() user: RequestUser, @Query() query: ListPaymentEntriesDto) {
    return this.entries.list(requireCompanyId(user), query);
  }

  @RequirePermission('accounting:read')
  @Get('outstanding')
  @ApiOperation({ summary: "A party's open invoices or bills, and its entries with money left to allocate" })
  outstanding(@CurrentUser() user: RequestUser, @Query() query: OutstandingQueryDto) {
    return this.entries.outstanding(requireCompanyId(user), query.paymentType, query.partyId);
  }

  @RequirePermission('accounting:read')
  @Get(':id')
  @ApiOperation({ summary: 'A payment entry with its allocations' })
  get(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.entries.get(requireCompanyId(user), id);
  }

  @RequirePermission('accounting:post')
  @TrialDocumentCap('payments')
  @RequireStepUp()
  @Post()
  @ApiOperation({ summary: 'Record money received or paid (PE-<fiscal year>-NNNNN); posts now, or waits for approval at or above the threshold' })
  create(@CurrentUser() user: RequestUser, @Body() dto: CreatePaymentEntryDto) {
    return this.entries.create(user, requireCompanyId(user), dto);
  }

  @RequirePermission('accounting:post')
  @Post(':id/allocations')
  @ApiOperation({ summary: 'Allocate money left on the entry to invoices or bills' })
  allocate(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: AllocatePaymentEntryDto) {
    return this.entries.allocate(user, requireCompanyId(user), id, dto.allocations);
  }

  @RequirePermission('accounting:post')
  @Post(':id/allocations/:allocationId/unreconcile')
  @ApiOperation({ summary: 'Undo one allocation: the document is owed it again and the money is free again' })
  unreconcile(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('allocationId', new ParseUUIDPipe()) allocationId: string,
    @Body() dto: ReasonDto,
  ) {
    return this.entries.unreconcile(user, requireCompanyId(user), id, allocationId, dto.reason);
  }

  @RequirePermission('accounting:post')
  @RequireStepUp()
  @Post(':id/cancel')
  @ApiOperation({ summary: 'Cancel an entry with nothing allocated by reversing its voucher' })
  cancel(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: ReasonDto) {
    return this.entries.cancel(user, requireCompanyId(user), id, dto.reason);
  }
}
