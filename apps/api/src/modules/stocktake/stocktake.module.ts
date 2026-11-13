import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { StockModule } from '../stock/stock.module';
import { AuditModule } from '../audit/audit.module';
import { StocktakeController } from './stocktake.controller';
import { StocktakeService } from './stocktake.service';

@Module({ imports: [PrismaModule, StockModule, AuditModule], controllers: [StocktakeController], providers: [StocktakeService], exports: [StocktakeService] })
export class StocktakeModule {}
