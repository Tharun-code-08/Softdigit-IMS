import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { DocumentPdfService } from './document-pdf.service';
import type { DocumentPdfKind } from './document-pdf.types';
import { AuthenticatedOnly } from '../decorators/authenticated-only.decorator';
import { CurrentUser } from '../decorators/current-user.decorator';
import type { RequestUser } from '../types/request-user';
import { DocumentDesignService } from './document-design.service';
import { documentKinds, placeholders } from './document-design';

@AuthenticatedOnly('DocumentDesignService requires tenant administrator and validates branch ownership')
@Controller('document-designs')
export class DocumentDesignController {
  constructor(private readonly designs: DocumentDesignService, private readonly pdf: DocumentPdfService) {}
  @Post(':kind/preview/:id')
  async preview(@CurrentUser() user: RequestUser, @Param('kind') kind: string, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Res() res: Response) {
    const result = await this.designs.preview(user, kind, body, () => this.pdf.renderPdf(user, kind as DocumentPdfKind, id));
    res.set({ 'Content-Type': 'application/pdf', 'Cache-Control': 'no-store', 'Content-Disposition': 'inline; filename="template-preview.pdf"' });
    res.send(result.buffer);
  }
  @Get('vocabulary') vocabulary() { return { kinds: documentKinds, placeholders }; }
  @Get(':kind') read(@CurrentUser() user: RequestUser, @Param('kind') kind: string, @Query('shopId') shopId?: string) { return this.designs.read(user, kind, shopId); }
  @Put(':kind/draft') draft(@CurrentUser() user: RequestUser, @Param('kind') kind: string, @Body() body: unknown, @Query('shopId') shopId?: string) { return this.designs.change(user, kind, 'draft', body, shopId); }
  @Post(':kind/publish') publish(@CurrentUser() user: RequestUser, @Param('kind') kind: string, @Query('shopId') shopId?: string) { return this.designs.change(user, kind, 'publish', null, shopId); }
  @Post(':kind/rollback') rollback(@CurrentUser() user: RequestUser, @Param('kind') kind: string, @Body() body: unknown, @Query('shopId') shopId?: string) { return this.designs.change(user, kind, 'rollback', body, shopId); }
}
