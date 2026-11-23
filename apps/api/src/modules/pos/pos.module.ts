import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { StockModule } from '../stock/stock.module';
import { BillingModule } from '../billing/billing.module';
import { AuditModule } from '../audit/audit.module';
import { PricingModule } from '../pricing/pricing.module';
import { PosController } from './pos.controller';
import { PosService } from './pos.service';

@Module({ imports: [PrismaModule, StockModule, BillingModule, AuditModule, PricingModule], controllers: [PosController], providers: [PosService], exports: [PosService] })
export class PosModule {}
