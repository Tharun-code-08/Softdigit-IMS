import { SerialsModule } from '../serials/serials.module';
import { Module } from '@nestjs/common';
import { StockModule } from '../stock/stock.module';
import { DamagedStockController } from './damaged-stock.controller';
import { DamagedStockService } from './damaged-stock.service';

@Module({
  imports: [StockModule, SerialsModule],
  controllers: [DamagedStockController],
  providers: [DamagedStockService],
  exports: [DamagedStockService],
})
export class DamagedStockModule {}
