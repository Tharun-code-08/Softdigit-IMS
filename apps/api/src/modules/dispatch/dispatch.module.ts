import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { TenantConfigModule } from '../../common/config/config.module';
import { AuditModule } from '../audit/audit.module';
import { SalesOrdersModule } from '../sales-orders/sales-orders.module';
import { StockModule } from '../stock/stock.module';
import { DeliveryNotesController } from './delivery-notes.controller';
import { DeliveryNotesService } from './delivery-notes.service';
import { RESERVATION_EXPIRY_QUEUE, ReservationExpiryProcessor, ReservationExpiryScheduler } from './reservation-expiry.jobs';
import { ReservationExpiryService } from './reservation-expiry.service';

/** B3.5: the dispatch chain: delivery notes, pick lists and reservation expiry. */
@Module({
  imports: [PrismaModule, StockModule, AuditModule, TenantConfigModule, SalesOrdersModule, BullModule.registerQueue({ name: RESERVATION_EXPIRY_QUEUE })],
  controllers: [DeliveryNotesController],
  providers: [DeliveryNotesService, ReservationExpiryService, ReservationExpiryScheduler, ReservationExpiryProcessor],
  exports: [DeliveryNotesService, ReservationExpiryService],
})
export class DispatchModule {}
