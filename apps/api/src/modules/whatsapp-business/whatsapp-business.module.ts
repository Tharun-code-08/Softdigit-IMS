import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { MetaGraphClient } from './meta-graph.client';
import { WhatsAppBusinessController } from './whatsapp-business.controller';
import { WhatsAppBusinessService } from './whatsapp-business.service';

/** A workspace's own WhatsApp Business number (Meta Embedded Signup) for customer documents. */
@Module({
  imports: [PrismaModule],
  controllers: [WhatsAppBusinessController],
  providers: [WhatsAppBusinessService, MetaGraphClient],
  exports: [WhatsAppBusinessService, MetaGraphClient],
})
export class WhatsAppBusinessModule {}
