import { BadRequestException, Body, Controller, Get, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireAnyPermission } from '../../common/decorators/require-any-permission.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { DocumentPdfService } from '../../common/pdf/document-pdf.service';
import type { RequestUser } from '../../common/types/request-user';
import { DocumentWhatsAppService } from './document-whatsapp.service';
import { SendDocumentWhatsAppDto, UpdateWhatsAppConsentDto } from './dto/whatsapp-business.dto';
import { isWhatsAppDocumentKind, type WhatsAppDocumentKind } from './whatsapp-business.constants';

/** Customer documents on the workspace's WhatsApp number: each document's sends, and each customer's choice. */
@ApiTags('documents')
@ApiBearerAuth()
@Controller('whatsapp-documents')
export class WhatsAppDocumentsController {
  constructor(
    private readonly documents: DocumentWhatsAppService,
    private readonly documentPdf: DocumentPdfService,
  ) {}

  @RequirePermission('shop:read')
  @Get('customers/:customerId/consent')
  @ApiOperation({ summary: 'Whether the customer gets WhatsApp messages from the shop' })
  consent(@CurrentUser() user: RequestUser, @Param('customerId', new ParseUUIDPipe()) customerId: string) {
    return this.documents.consent(companyOf(user), customerId);
  }

  @RequirePermission('shop:write')
  @Put('customers/:customerId/consent')
  @ApiOperation({ summary: 'Record whether the customer gets WhatsApp messages from the shop' })
  setConsent(
    @CurrentUser() user: RequestUser,
    @Param('customerId', new ParseUUIDPipe()) customerId: string,
    @Body() dto: UpdateWhatsAppConsentDto,
  ) {
    return this.documents.setConsent(companyOf(user), customerId, dto.allowed);
  }

  @RequirePermission('shop:read')
  @Get(':kind/:id')
  @ApiOperation({ summary: 'A document’s WhatsApp sends, newest first' })
  async history(@CurrentUser() user: RequestUser, @Param('kind') kind: string, @Param('id', new ParseUUIDPipe()) id: string) {
    const k = await this.access(user, kind, id);
    return this.documents.history(companyOf(user), k, id);
  }

  @RequireAnyPermission('shop:write', 'billing:write')
  @Post(':kind/:id/send')
  @ApiOperation({ summary: 'Send the document to the customer on WhatsApp now' })
  async send(@CurrentUser() user: RequestUser, @Param('kind') kind: string, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto?: SendDocumentWhatsAppDto) {
    const k = await this.access(user, kind, id);
    return this.documents.sendNow(user.id, k, id, dto?.mobile);
  }

  private async access(user: RequestUser, kind: string, id: string): Promise<WhatsAppDocumentKind> {
    if (!isWhatsAppDocumentKind(kind)) throw new BadRequestException(`Documents of kind ${kind} are not sent on WhatsApp`);
    // A till bill is the sale's invoice: the same access.
    await this.documentPdf.assertDocumentAccess(user, kind === 'pos-bill' ? 'invoice' : kind, id);
    return kind;
  }
}

function companyOf(user: RequestUser): string {
  if (!user.companyId) throw new BadRequestException('Company context is required');
  return user.companyId;
}
