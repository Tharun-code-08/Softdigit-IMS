import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  Patch,
  ParseUUIDPipe,
  Post,
  UploadedFile,
  UseInterceptors,
  Query,
} from '@nestjs/common';
import { SendDocumentEmailDto } from '../document-email/dto/send-document-email.dto';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { FileInterceptor } from '@nestjs/platform-express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { SystemAccess } from '../../common/decorators/system-access.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { returnImageMulterOptions } from '../../common/upload/return-image-multer.options';
import { ApplyCreditNoteDto } from './dto/apply-credit-note.dto';
import { CreateCustomerReturnDto } from './dto/create-customer-return.dto';
import { CreateCustomerRefundDto } from './dto/create-customer-refund.dto';
import { CreateSupplierReturnDto } from './dto/create-supplier-return.dto';
import { UpdateSupplierReturnDto } from './dto/update-supplier-return.dto';
import { UploadSupplierReturnImageDto } from './dto/upload-supplier-return-image.dto';
import { ReturnsService } from './returns.service';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { takeOf } from '../../common/utils/pagination';
import { TrialDocumentCap } from '../billing/decorators/trial-document-cap.decorator';
import { SaveKey } from '../../common/decorators/save-key.decorator';
import { RequireStepUp } from '../../common/auth/step-up';

@ApiTags('Returns')
@ApiBearerAuth()
@RequiresModule('returns')
@Controller('returns')
export class ReturnsController {
  constructor(private readonly service: ReturnsService) {}

  // The two lists read their query by name, so that a parameter an older client sends is ignored as before, not refused.
  @Get('customer')
  @RequirePermission('shop:read')
  @ApiOperation({ summary: 'List customer returns: page by page with take or cursor, else the newest 200' })
  listCustomer(
    @CurrentUser() user: RequestUser,
    @Query('shop_id') shopId?: string,
    @Query('search') search?: string,
    @Query('take') take?: string,
    @Query('cursor') cursor?: string,
  ) {
    return this.service.listCustomerReturns(user, { shop_id: shopId, search, take: takeOf(take), cursor });
  }

  // Before ':id', which would otherwise read it as a return's id.
  @Get('customer/returnable')
  @RequirePermission('shop:read')
  @ApiOperation({ summary: "A bill's lines with what was sold, what already came back and what still can" })
  returnable(@CurrentUser() user: RequestUser, @Query('invoiceId', new ParseUUIDPipe()) invoiceId: string) {
    return this.service.returnableBill(user, invoiceId);
  }

  @Post('customer/preview')
  @RequirePermission('shop:write')
  @ApiOperation({ summary: 'Work out a customer return without saving it: tax, what settles the bill, what can be handed back' })
  previewCustomer(@CurrentUser() user: RequestUser, @Body() dto: CreateCustomerReturnDto) {
    return this.service.previewCustomerReturn(user, dto);
  }

  @Get('customer/:id')
  @RequirePermission('shop:read')
  @ApiOperation({ summary: 'One customer return with its lines, credit note and money handed back' })
  getCustomer(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.service.getCustomerReturn(user, id);
  }

  @Post('customer/:id/cancel')
  @RequirePermission('shop:write')
  @ApiOperation({ summary: 'Cancel a draft customer return' })
  cancelCustomer(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.service.cancelCustomerReturn(user, id);
  }

  @Post('customer/:id/refund')
  @RequirePermission('shop:write')
  @RequireStepUp()
  @ApiOperation({ summary: 'Record money handed back for a posted return, out of its credit note' })
  refundCustomer(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: CreateCustomerRefundDto,
    @SaveKey() idempotencyKey?: string,
  ) {
    return this.service.refundCustomerReturn(user, id, dto, idempotencyKey);
  }

  @Post('customer')
  @RequirePermission('shop:write')
  @ApiOperation({ summary: 'Create a customer return (DRAFT)' })
  createCustomer(
    @CurrentUser() user: RequestUser,
    @Body() dto: CreateCustomerReturnDto,
    @SaveKey() idempotencyKey?: string,
  ) {
    return this.service.createCustomerReturn(user, dto, idempotencyKey);
  }

  @Post('customer/:id/post')
  @RequirePermission('shop:write')
  @RequireStepUp()
  @TrialDocumentCap('invoices')
  @ApiOperation({ summary: 'Post a customer return: stock back-in + credit note' })
  postCustomer(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.postCustomerReturn(user, id);
  }

  @Post('credit-notes/:id/apply')
  @RequirePermission('shop:write')
  @ApiOperation({ summary: 'Apply unapplied credit from a credit note to an open invoice of the same customer' })
  applyCreditNote(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ApplyCreditNoteDto,
  ) {
    return this.service.applyCreditNote(user, id, dto);
  }

  @Get('supplier')
  @RequirePermission('shop:read')
  @ApiOperation({ summary: 'List supplier returns: page by page with take or cursor, else the newest 200' })
  listSupplier(
    @CurrentUser() user: RequestUser,
    @Query('shop_id') shopId?: string,
    @Query('search') search?: string,
    @Query('take') take?: string,
    @Query('cursor') cursor?: string,
  ) {
    return this.service.listSupplierReturns(user, { shop_id: shopId, search, take: takeOf(take), cursor });
  }

  @Get('supplier/:id')
  @RequirePermission('shop:read')
  @ApiOperation({ summary: 'Get supplier return detail' })
  getSupplier(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.getSupplierReturn(user, id);
  }

  @Post('supplier')
  @RequirePermission('shop:write')
  @ApiOperation({ summary: 'Create a supplier return (DRAFT)' })
  createSupplier(
    @CurrentUser() user: RequestUser,
    @Body() dto: CreateSupplierReturnDto,
    @Headers('x-idempotency-key') idempotencyKey?: string,
  ) {
    return this.service.createSupplierReturn(user, { ...dto, idempotencyKey: dto.idempotencyKey ?? idempotencyKey });
  }

  @Patch('supplier/:id')
  @RequirePermission('shop:write')
  @ApiOperation({ summary: 'Update a supplier return draft' })
  updateSupplier(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateSupplierReturnDto,
  ) {
    return this.service.updateSupplierReturn(user, id, dto);
  }

  @Post('supplier/:id/images')
  @RequirePermission('shop:write')
  @ApiOperation({ summary: 'Upload a supplier return image' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
        returnItemId: { type: 'string', format: 'uuid', nullable: true },
      },
      required: ['file'],
    },
  })
  @UseInterceptors(FileInterceptor('file', returnImageMulterOptions))
  uploadSupplierImage(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UploadSupplierReturnImageDto,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.service.uploadSupplierReturnImage(user, id, dto, file);
  }

  @Delete('supplier/:id/images/:imageId')
  @RequirePermission('shop:write')
  @ApiOperation({ summary: 'Delete a supplier return image' })
  deleteSupplierImage(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('imageId', new ParseUUIDPipe()) imageId: string,
  ) {
    return this.service.removeSupplierReturnImage(user, id, imageId);
  }

  @Post('supplier/:id/submit')
  @RequirePermission('shop:write')
  @ApiOperation({ summary: 'Submit supplier return and send acknowledgement email' })
  submitSupplier(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.submitSupplierReturn(user, id);
  }

  @Post('supplier/:id/send')
  @RequirePermission('shop:write')
  @ApiOperation({ summary: 'Resend supplier return notice email (with PDF and images)' })
  sendSupplier(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query('resend') resend?: string,
    @Query('draft') draft?: string,
    @Body() body?: SendDocumentEmailDto,
  ) {
    return this.service.sendSupplierReturnNotice(user, id, { resend: resend === 'true', draft: draft === 'true', compose: body });
  }

  @Post('supplier/:id/acknowledge')
  @RequirePermission('shop:write')
  @ApiOperation({ summary: 'Manually accept/acknowledge a submitted supplier return and post stock' })
  acknowledgeSupplier(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.manuallyAcknowledgeSupplierReturn(user, id);
  }

  @Post('supplier/:id/cancel')
  @RequirePermission('shop:write')
  @ApiOperation({ summary: 'Cancel a supplier return' })
  cancelSupplier(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.cancelSupplierReturn(user, id);
  }

  @Post('supplier/:id/post')
  @RequirePermission('shop:write')
  @ApiOperation({ summary: 'Legacy supplier return posting endpoint' })
  postSupplier(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.postSupplierReturn(user, id);
  }

  @Public()
  @SystemAccess('Supplier return link: finds the return by its token, across companies')
  @Get('supplier/public/:token')
  @ApiOperation({ summary: 'Public supplier return acknowledgement preview' })
  getSupplierPublic(@Param('token') token: string) {
    return this.service.getSupplierReturnPublic(token);
  }

  @Public()
  @SystemAccess('Supplier return link: finds the return by its token, across companies')
  @Post('supplier/public/:token/acknowledge')
  @ApiOperation({ summary: 'Public supplier acknowledgement for a return notice' })
  acknowledgeSupplierPublic(@Param('token') token: string) {
    return this.service.acknowledgeSupplierReturn(token);
  }
}
