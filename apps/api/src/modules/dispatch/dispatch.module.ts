import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { TenantConfigModule } from '../../common/config/config.module';
import { AuditModule } from '../audit/audit.module';
import { SalesOrdersModule } from '../sales-orders/sales-orders.module';
import { StockModule } from '../stock/stock.module';
import { DeliveryNotesController } from './delivery-notes.controller';
import { DeliveryNotesService } from './delivery-notes.service';

/** B3.5: the dispatch chain (delivery notes; pick lists later). */
@Module({
  imports: [PrismaModule, StockModule, AuditModule, TenantConfigModule, SalesOrdersModule],
  controllers: [DeliveryNotesController],
  providers: [DeliveryNotesService],
  exports: [DeliveryNotesService],
})
export class DispatchModule {}
