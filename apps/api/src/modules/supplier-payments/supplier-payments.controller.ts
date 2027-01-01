import { RequireStepUp } from '../../common/auth/step-up';
import { Body, Controller, Get, Headers, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { SendDocumentEmailDto } from '../document-email/dto/send-document-email.dto';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { CreateSupplierPaymentDto } from './dto/create-supplier-payment.dto';
import { ListSupplierPaymentsDto } from './dto/list-supplier-payments.dto';
import { ReverseSupplierPaymentDto } from './dto/reverse-supplier-payment.dto';
import { SupplierPaymentsService } from './supplier-payments.service';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { listPaymentModes } from '../../common/finance/payment-modes';
import { PrismaService } from '../../prisma/prisma.service';
import { RequireAnyPermission } from '../../common/decorators/require-any-permission.decorator';
import { TrialDocumentCap } from '../billing/decorators/trial-document-cap.decorator';
import { assertPaymentMethodFromPhone } from '../../common/utils/payment-method';

@ApiTags('supplier-payments')
@ApiBearerAuth()
@RequiresModule('supplier-payments')
@Controller('supplier-payments')
export class SupplierPaymentsController {
  constructor(
    private readonly supplierPayments: SupplierPaymentsService,
    private readonly prisma: PrismaService,
  ) {}

  @RequirePermission('shop:read')
  @Get()
  @ApiOperation({ summary: 'List supplier payments (paginated, shop-scoped)' })
  list(@CurrentUser() user: RequestUser, @Query() query: ListSupplierPaymentsDto) {
    return this.supplierPayments.list(user, query);
  }

  /** Apps plan S15: the books' modes of payment for the method picker (empty until the books are active). Before :id. */
  @RequirePermission('shop:read')
  @Get('modes-of-payment')
  @ApiOperation({ summary: "The books' modes of payment, for choosing a payment method" })
  modes(@CurrentUser() user: RequestUser) {
    return listPaymentModes(this.prisma, user.companyId);
  }

  @RequirePermission('shop:read')
  @Get(':id')
  @ApiOperation({ summary: 'One supplier payment, with its bill and supplier (apps plan S10)' })
  get(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.supplierPayments.get(user, id);
  }

  @RequireAnyPermission('shop:write', 'billing:write')
  @TrialDocumentCap('payments')
  @RequireStepUp()
  @Post()
  @ApiOperation({ summary: 'Record a payment against a supplier bill (idempotent)' })
  @ApiHeader({
    name: 'x-idempotency-key',
    required: false,
    description:
      'Client-supplied idempotency key. Repeat requests with the same key return the original payment.',
  })
  @ApiResponse({ status: 201, description: 'The created (or replayed) supplier payment.' })
  @ApiResponse({
    status: 409,
    description: 'Concurrent payment modified the supplier bill; please retry.',
  })
  @ApiResponse({
    status: 400,
    description: 'Amount exceeds open balance or supplier bill is voided.',
  })
  create(
    @CurrentUser() user: RequestUser,
    @Body() dto: CreateSupplierPaymentDto,
    @Headers('x-idempotency-key') idempotencyKey?: string,
  ) {
    assertPaymentMethodFromPhone(dto.method);
    return this.supplierPayments.create(user, {
      ...dto,
      idempotencyKey: dto.idempotencyKey ?? idempotencyKey,
    });
  }

  @RequireAnyPermission('shop:write', 'billing:write')
  @RequireStepUp()
  @Post(':id/reverse')
  @ApiOperation({ summary: 'Reverse a supplier payment and restore bill balance' })
  @ApiResponse({ status: 409, description: 'Concurrent bill update; retry reversal.' })
  reverse(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ReverseSupplierPaymentDto,
  ) {
    return this.supplierPayments.reverse(user, id, dto);
  }

  @RequireAnyPermission('shop:write', 'billing:write')
  @Post(':id/send')
  @ApiOperation({ summary: 'Email supplier payment to supplier (with PDF attachment)' })
  send(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query('resend') resend?: string,
    @Query('draft') draft?: string,
    @Body() body?: SendDocumentEmailDto,
  ) {
    return this.supplierPayments.sendToSupplier(user, id, { resend: resend === 'true', draft: draft === 'true', compose: body });
  }
}
