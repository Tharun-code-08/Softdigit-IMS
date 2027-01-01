import { RequireStepUp } from '../../common/auth/step-up';
import { Body, Controller, Get, Headers, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { SendDocumentEmailDto } from '../document-email/dto/send-document-email.dto';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { CreatePaymentDto } from './dto/create-payment.dto';
import { ListPaymentsDto } from './dto/list-payments.dto';
import { ReversePaymentDto } from './dto/reverse-payment.dto';
import { PaymentsService } from './payments.service';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { listPaymentModes } from '../../common/finance/payment-modes';
import { PrismaService } from '../../prisma/prisma.service';
import { RequireAnyPermission } from '../../common/decorators/require-any-permission.decorator';
import { TrialDocumentCap } from '../billing/decorators/trial-document-cap.decorator';
import { assertPaymentMethodFromPhone } from '../../common/utils/payment-method';

@ApiTags('payments')
@ApiBearerAuth()
@RequiresModule('payments')
@Controller('payments')
export class PaymentsController {
  constructor(
    private readonly payments: PaymentsService,
    private readonly prisma: PrismaService,
  ) {}

  @RequirePermission('shop:read')
  @Get()
  @ApiOperation({ summary: 'List payment receipts (paginated, shop-scoped)' })
  list(@CurrentUser() user: RequestUser, @Query() query: ListPaymentsDto) {
    return this.payments.list(user, query);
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
  @ApiOperation({ summary: 'One payment receipt, with its invoice and customer (apps plan S10)' })
  get(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.payments.get(user, id);
  }

  @RequireAnyPermission('shop:write', 'billing:write')
  @TrialDocumentCap('payments')
  @RequireStepUp()
  @Post()
  @ApiOperation({ summary: 'Record a payment against an invoice (idempotent)' })
  @ApiHeader({
    name: 'x-idempotency-key',
    required: false,
    description:
      'Client-supplied idempotency key. Repeat requests with the same key return the original payment.',
  })
  @ApiResponse({ status: 201, description: 'The created (or replayed) payment receipt.' })
  @ApiResponse({ status: 409, description: 'Concurrent payment modified the invoice; please retry.' })
  @ApiResponse({ status: 400, description: 'Amount exceeds open balance or invoice is voided.' })
  create(
    @CurrentUser() user: RequestUser,
    @Body() dto: CreatePaymentDto,
    @Headers('x-idempotency-key') idempotencyKey?: string,
  ) {
    assertPaymentMethodFromPhone(dto.method);
    return this.payments.create(user, {
      ...dto,
      idempotencyKey: dto.idempotencyKey ?? idempotencyKey,
    });
  }

  /** Undoing money received is for those who keep the books: shop:write alone records a receipt, and does not reverse one. */
  @RequirePermission('billing:write')
  @RequireStepUp()
  @Post(':id/reverse')
  @ApiOperation({ summary: 'Reverse a payment receipt: it is kept and marked, and its invoice is owed the money again' })
  @ApiResponse({ status: 201, description: 'The reversed receipt, and what its invoice has paid now.' })
  @ApiResponse({ status: 400, description: 'The invoice is void, the receipt is of a counter sale, or its money was handed back.' })
  @ApiResponse({ status: 409, description: 'Already reversed, made by a payment entry, or the invoice changed meanwhile.' })
  reverse(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ReversePaymentDto,
  ) {
    return this.payments.reverse(user, id, dto);
  }

  @RequireAnyPermission('shop:write', 'billing:write')
  @Post(':id/send')
  @ApiOperation({ summary: 'Email payment receipt to customer (with PDF attachment)' })
  send(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query('resend') resend?: string,
    @Query('draft') draft?: string,
    @Body() body?: SendDocumentEmailDto,
  ) {
    return this.payments.sendToCustomer(user, id, { resend: resend === 'true', draft: draft === 'true', compose: body });
  }
}
