import { SerialsModule } from '../serials/serials.module';
import { Module } from '@nestjs/common';
import { StockModule } from '../stock/stock.module';
import { StockTransfersController } from './stock-transfers.controller';
import { StockTransfersService } from './stock-transfers.service';
import { MaterialRequestLinksModule } from '../material-requests/links/material-request-links.module';

@Module({
  imports: [StockModule, MaterialRequestLinksModule, SerialsModule],
  controllers: [StockTransfersController],
  providers: [StockTransfersService],
  exports: [StockTransfersService],
})
export class StockTransfersModule {}
