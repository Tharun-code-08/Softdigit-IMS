import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { StockModule } from '../stock/stock.module';
import { BillingModule } from '../billing/billing.module';
import { AuditModule } from '../audit/audit.module';
import { PricingModule } from '../pricing/pricing.module';
import { PosController } from './pos.controller';
import { PosService } from './pos.service';
import { PosProfilesController } from './pos-profiles.controller';
import { PosProfilesService } from './pos-profiles.service';

@Module({ imports: [PrismaModule, StockModule, BillingModule, AuditModule, PricingModule], controllers: [PosController, PosProfilesController], providers: [PosService, PosProfilesService], exports: [PosService, PosProfilesService] })
export class PosModule {}
