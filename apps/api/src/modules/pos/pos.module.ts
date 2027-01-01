import { SerialsModule } from '../serials/serials.module';
import { WhatsAppBusinessModule } from '../whatsapp-business/whatsapp-business.module';
import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { StockModule } from '../stock/stock.module';
import { BillingModule } from '../billing/billing.module';
import { AuditModule } from '../audit/audit.module';
import { PricingModule } from '../pricing/pricing.module';
import { PosController } from './pos.controller';
import { PosService } from './pos.service';
import { PosSalesService } from './pos-sales.service';
import { PosMenuController } from './pos-menu.controller';
import { PosMenuService } from './pos-menu.service';
import { PosProfilesController } from './pos-profiles.controller';
import { PosProfilesService } from './pos-profiles.service';
import { PosShiftsController } from './pos-shifts.controller';
import { PosShiftsService } from './pos-shifts.service';
import { PosDaySummaryController } from './pos-day-summary.controller';
import { PosDaySummaryService } from './pos-day-summary.service';

@Module({ imports: [PrismaModule, StockModule, BillingModule, AuditModule, PricingModule, SerialsModule, WhatsAppBusinessModule], controllers: [PosController, PosMenuController, PosProfilesController, PosShiftsController, PosDaySummaryController], providers: [PosService, PosSalesService, PosMenuService, PosProfilesService, PosShiftsService, PosDaySummaryService], exports: [PosService, PosProfilesService, PosShiftsService] })
export class PosModule {}
