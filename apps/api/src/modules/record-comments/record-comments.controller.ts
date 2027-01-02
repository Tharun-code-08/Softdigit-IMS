import {
  Body,
  Controller,
  Delete,
  Get,
  HttpException,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  Type,
  UploadedFile,
  UseInterceptors,
  applyDecorators,
} from '@nestjs/common';
import { ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireAnyPermission } from '../../common/decorators/require-any-permission.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { MAX_FILE_BYTES } from '../../common/record-comments/file-rules';
import { RECORD_KINDS, type RecordKind } from '../../common/record-comments/record-kinds';
import type { RequestUser } from '../../common/types/request-user';
import { oneFileUpload } from '../../common/upload/one-file-upload';
import { AddCommentDto, type CommentDto, type FileDto } from './record-comments.dto';
import { RecordCommentsService } from './record-comments.service';

const tooLarge = () =>
  new HttpException({ code: 'FILE_TOO_LARGE', message: 'A file can be up to 15 MB.' }, HttpStatus.BAD_REQUEST);

/** RFC 5987: the name in full, whatever the language. */
const encodedName = (name: string) =>
  encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/**
 * The comments of one kind of record, under the record's own address. Each kind gets its own class, so that the usual
 * permission, module and subscription guards apply to it as to the record itself.
 */
function recordCommentsController(kind: RecordKind, name: string) {
  const record = RECORD_KINDS[kind];
  const { type, permission } = record;
  const MayOpen = 'orPermission' in record ? RequireAnyPermission(permission, record.orPermission) : RequirePermission(permission);
  const InModule = 'module' in record ? RequiresModule(record.module) : applyDecorators();

  @ApiTags('record-comments')
  @InModule
  @MayOpen
  @Controller(`${kind}/:recordId/comments`)
  class RecordComments {
    constructor(readonly comments: RecordCommentsService) {}

    @Get()
    @ApiOperation({ summary: 'Comments on the record, oldest first' })
    list(@CurrentUser() user: RequestUser, @Param('recordId', ParseUUIDPipe) recordId: string): Promise<CommentDto[]> {
      return this.comments.list(user, type, recordId);
    }

    @Get('people')
    @ApiOperation({ summary: 'Who can be named in a comment here, and gets a notice' })
    people(@CurrentUser() user: RequestUser, @Param('recordId', ParseUUIDPipe) recordId: string): Promise<{ id: string; name: string }[]> {
      return this.comments.people(user, type, recordId);
    }

    @Post()
    @ApiOperation({ summary: 'Add a comment, naming the files that follow' })
    add(
      @CurrentUser() user: RequestUser,
      @Param('recordId', ParseUUIDPipe) recordId: string,
      @Body() dto: AddCommentDto,
    ): Promise<CommentDto> {
      return this.comments.add(user, type, recordId, dto);
    }

    @Post(':commentId/files/:fileId')
    @ApiOperation({ summary: 'Upload one file of a comment' })
    @ApiConsumes('multipart/form-data')
    @UseInterceptors(oneFileUpload('file', MAX_FILE_BYTES, tooLarge))
    upload(
      @CurrentUser() user: RequestUser,
      @Param('recordId', ParseUUIDPipe) recordId: string,
      @Param('commentId', ParseUUIDPipe) commentId: string,
      @Param('fileId', ParseUUIDPipe) fileId: string,
      @UploadedFile() file: Express.Multer.File | undefined,
    ): Promise<FileDto> {
      return this.comments.upload(user, type, recordId, commentId, fileId, file);
    }

    @Get(':commentId/files/:fileId')
    @ApiOperation({ summary: 'Download a file' })
    async open(
      @CurrentUser() user: RequestUser,
      @Param('recordId', ParseUUIDPipe) recordId: string,
      @Param('commentId', ParseUUIDPipe) commentId: string,
      @Param('fileId', ParseUUIDPipe) fileId: string,
      @Res() response: Response,
    ): Promise<void> {
      const file = await this.comments.open(user, type, recordId, commentId, fileId);
      response.set({
        'Content-Type': file.contentType,
        'Content-Disposition': `attachment; filename*=UTF-8''${encodedName(file.name)}`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      });
      response.send(file.content);
    }

    @Delete(':commentId')
    @ApiOperation({ summary: 'Delete a comment and its files' })
    removeComment(
      @CurrentUser() user: RequestUser,
      @Param('recordId', ParseUUIDPipe) recordId: string,
      @Param('commentId', ParseUUIDPipe) commentId: string,
    ): Promise<CommentDto> {
      return this.comments.removeComment(user, type, recordId, commentId);
    }

    @Delete(':commentId/files/:fileId')
    @ApiOperation({ summary: 'Delete one file of a comment' })
    removeFile(
      @CurrentUser() user: RequestUser,
      @Param('recordId', ParseUUIDPipe) recordId: string,
      @Param('commentId', ParseUUIDPipe) commentId: string,
      @Param('fileId', ParseUUIDPipe) fileId: string,
    ): Promise<CommentDto> {
      return this.comments.removeFile(user, type, recordId, commentId, fileId);
    }
  }

  Object.defineProperty(RecordComments, 'name', { value: `${name}CommentsController` });
  return RecordComments as Type<InstanceType<typeof RecordComments>>;
}

export const MaterialRequestCommentsController = recordCommentsController('material-requests', 'MaterialRequest');
export const PurchaseOrderCommentsController = recordCommentsController('purchase-orders', 'PurchaseOrder');
export const GoodsReceiptCommentsController = recordCommentsController('goods-receipts', 'GoodsReceipt');
export const ProductCommentsController = recordCommentsController('products', 'Product');
export const GoodsIssueCommentsController = recordCommentsController('goods-issues', 'GoodsIssue');
export const SupplierReturnCommentsController = recordCommentsController('returns/supplier', 'SupplierReturn');
export const StockTransferCommentsController = recordCommentsController('stock-transfers', 'StockTransfer');
export const StocktakeCommentsController = recordCommentsController('stocktakes', 'Stocktake');
export const SalesQuotationCommentsController = recordCommentsController('sales-quotations', 'SalesQuotation');
export const SalesOrderCommentsController = recordCommentsController('sales-orders', 'SalesOrder');
export const DeliveryNoteCommentsController = recordCommentsController('delivery-notes', 'DeliveryNote');
export const LeadCommentsController = recordCommentsController('crm/leads', 'Lead');
export const TicketCommentsController = recordCommentsController('crm/complaints', 'Ticket');
export const DealCommentsController = recordCommentsController('crm/deals', 'Deal');
export const SupplierBillCommentsController = recordCommentsController('supplier-bills', 'SupplierBill');
export const DamagedStockCommentsController = recordCommentsController('damaged-stock', 'DamagedStock');
