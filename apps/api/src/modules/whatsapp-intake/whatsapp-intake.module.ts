import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { StorageModule } from '../../common/storage/storage.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { AgentPlatformModule } from '../agent-platform/agent-platform.module';
import { ProductsModule } from '../products/products.module';
import { CustomersModule } from '../customers/customers.module';
import { GoodsReceiptsModule } from '../goods-receipts/goods-receipts.module';
import { PaymentsModule } from '../payments/payments.module';
import { SupplierBillsModule } from '../supplier-bills/supplier-bills.module';
import { SuppliersModule } from '../suppliers/suppliers.module';
import { WhatsAppBusinessModule } from '../whatsapp-business/whatsapp-business.module';
import { IntakeApplyService } from './intake-apply.service';
import { IntakeChannelsService } from './intake-channels.service';
import { IntakeEvaluateService } from './intake-evaluate.service';
import { IntakeExtractionService } from './intake-extraction.service';
import { IntakeInboxService } from './intake-inbox.service';
import { IntakeSendersService } from './intake-senders.service';
import { IntakeController } from './intake.controller';
import { WHATSAPP_INTAKE_QUEUE } from './intake.constants';
import { IntakeProcessor } from './intake.processor';
import { IntakeService } from './intake.service';

/**
 * WhatsApp Document Engine: photos of purchase bills, payment receipts and visiting cards sent on WhatsApp are read,
 * checked, confirmed and applied. The assistant's webhook hands the messages over (IntakeService.claim).
 */
@Module({
  imports: [
    PrismaModule,
    StorageModule,
    AgentPlatformModule,
    WhatsAppBusinessModule,
    SuppliersModule,
    GoodsReceiptsModule,
    SupplierBillsModule,
    PaymentsModule,
    CustomersModule,
    ProductsModule,
    BullModule.registerQueue({ name: WHATSAPP_INTAKE_QUEUE }),
  ],
  controllers: [IntakeController],
  providers: [
    IntakeService,
    IntakeInboxService,
    IntakeSendersService,
    IntakeChannelsService,
    IntakeExtractionService,
    IntakeEvaluateService,
    IntakeApplyService,
    IntakeProcessor,
  ],
  exports: [IntakeService],
})
export class WhatsAppIntakeModule {}
