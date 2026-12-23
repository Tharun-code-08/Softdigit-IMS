import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { RfqsModule } from '../rfqs/rfqs.module';
import { MaterialRequestLinksModule } from '../material-requests/links/material-request-links.module';
import { StockModule } from '../stock/stock.module';
import { PdfModule } from '../../common/pdf/pdf.module';
import { CommonPdfModule } from '../../common/pdf/common-pdf.module';
import { DocumentEmailModule } from '../document-email/document-email.module';
import { EmailNotificationsModule } from '../email-notifications/email-notifications.module';
import { BrandingModule } from '../../common/branding/branding.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { PurchaseOrdersController } from './purchase-orders.controller';
import { PurchaseOrdersService } from './purchase-orders.service';
import { PoCancelService } from './po-cancel.service';
import { PriceUpdatesController } from './price-updates.controller';
import { PriceUpdatesService } from './price-updates.service';
import { PurchaseOrderPdfService } from './purchase-order-pdf.service';

@Module({
  imports: [
    StockModule,
    BillingModule,
    RfqsModule,
    MaterialRequestLinksModule,
    PdfModule,
    CommonPdfModule,
    DocumentEmailModule,
    EmailNotificationsModule,
    BrandingModule,
    PrismaModule,
  ],
  controllers: [PurchaseOrdersController, PriceUpdatesController],
  providers: [PurchaseOrdersService, PoCancelService, PriceUpdatesService, PurchaseOrderPdfService],
  exports: [PurchaseOrdersService, PurchaseOrderPdfService],
})
export class PurchaseOrdersModule {}
