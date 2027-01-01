import { Controller, Get, Param, ParseUUIDPipe, Query, Res, Logger } from '@nestjs/common';
import { ApiBearerAuth, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { BadRequestException } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { DocumentPdfService } from '../../common/pdf/document-pdf.service';
import { isDocumentPdfKind } from '../../common/pdf/document-pdf.types';
import { DocumentEmailService } from '../document-email/document-email.service';
import { DOCUMENT_KIND_TO_ENTITY } from '../document-email/document-email.constants';
import { parsePaperSize } from '../../common/pdf/paper-size';

@ApiTags('documents')
@ApiBearerAuth()
@Controller('documents')
export class DocumentsController {
  private readonly logger = new Logger(DocumentsController.name);

  constructor(
    private readonly documentPdf: DocumentPdfService,
    private readonly documentEmail: DocumentEmailService,
  ) {}

  /**
   * The till's 80 mm receipt for a phone to print. Not one of the document kinds, as it has no paper sizes; declared
   * before the route that takes the kind. Whoever may read the invoice may have it.
   */
  @Throttle({ global: { ttl: 60_000, limit: 10 } })
  @Get('pos-bill/:id/pdf')
  async tillReceipt(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Res() res: Response) {
    await this.documentPdf.assertDocumentAccess(user, 'invoice', id);
    const result = await this.documentPdf.renderTillReceipt(id);
    res.set({
      'Content-Type': result.contentType,
      'Content-Disposition': `attachment; filename="${result.filename}"`,
      'Content-Length': result.buffer.length,
    });
    res.send(result.buffer);
  }

  @Throttle({ global: { ttl: 60_000, limit: 10 } })
  @Get(':kind/:id/pdf')
  @ApiQuery({ name: 'paper', required: false, description: "Invoices: half-a4 or a4; the company's invoice paper when omitted" })
  async downloadPdf(
    @CurrentUser() user: RequestUser,
    @Param('kind') kind: string,
    @Param('id') id: string,
    @Res() res: Response,
    @Query('paper') paper?: string,
  ) {
    try {
      this.logger.log(`PDF request: kind=${kind}, id=${id}, user=${user.id}`);

      if (!isDocumentPdfKind(kind)) {
        throw new BadRequestException(`Unsupported document kind: ${kind}`);
      }

      this.logger.log(`Rendering PDF for ${kind}:${id}`);
      const result = await this.documentPdf.renderPdf(user, kind, id, { paper: parsePaperSize(paper) });

      this.logger.log(`PDF rendered successfully: ${result.filename}`);
      res.set({
        'Content-Type': result.contentType,
        'Content-Disposition': `attachment; filename="${result.filename}"`,
        'Content-Length': result.buffer.length,
      });
      res.send(result.buffer);
    } catch (error) {
      this.logger.error(`PDF generation failed: ${error.message}`, error.stack);
      throw error;
    }
  }

  @Get(':kind/:id/email-history')
  async emailHistory(
    @CurrentUser() user: RequestUser,
    @Param('kind') kind: string,
    @Param('id') id: string,
  ) {
    if (!isDocumentPdfKind(kind)) {
      throw new BadRequestException(`Unsupported document kind: ${kind}`);
    }

    await this.documentPdf.assertDocumentAccess(user, kind, id);

    const entityType = DOCUMENT_KIND_TO_ENTITY[kind] ?? kind;
    const [history, summary] = await Promise.all([
      this.documentEmail.listHistory(entityType, id),
      this.documentEmail.getLatestSummary(entityType, id),
    ]);

    return { data: { history, summary } };
  }
}
