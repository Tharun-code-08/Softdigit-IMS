import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { CommonPdfModule } from '../../common/pdf/common-pdf.module';
import { CacheModule } from '../../common/cache/cache.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { DOCUMENT_WHATSAPP_QUEUE } from './document-whatsapp.constants';
import { DocumentWhatsAppProcessor } from './document-whatsapp.processor';
import { DocumentWhatsAppService } from './document-whatsapp.service';
import { MetaGraphClient } from './meta-graph.client';
import { WhatsAppBusinessController } from './whatsapp-business.controller';
import { WhatsAppBusinessService } from './whatsapp-business.service';
import { WhatsAppDocumentsController } from './whatsapp-documents.controller';
import { WhatsAppInboundService } from './whatsapp-inbound.service';
import { WhatsAppSenderAdminService } from './whatsapp-sender-admin.service';
import { WhatsAppTemplatesService } from './whatsapp-templates.service';

/**
 * A workspace's own WhatsApp Business number (Meta Embedded Signup) and the customer documents
 * sent on it.
 */
@Module({
  imports: [PrismaModule, CommonPdfModule, CacheModule, BullModule.registerQueue({ name: DOCUMENT_WHATSAPP_QUEUE })],
  controllers: [WhatsAppBusinessController, WhatsAppDocumentsController],
  providers: [WhatsAppBusinessService, WhatsAppTemplatesService, DocumentWhatsAppService, DocumentWhatsAppProcessor, WhatsAppInboundService, WhatsAppSenderAdminService, MetaGraphClient],
  exports: [WhatsAppBusinessService, WhatsAppSenderAdminService, DocumentWhatsAppService, WhatsAppInboundService, MetaGraphClient],
})
export class WhatsAppBusinessModule {}
