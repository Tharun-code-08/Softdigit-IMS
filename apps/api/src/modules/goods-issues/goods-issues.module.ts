import { SerialsModule } from '../serials/serials.module';
import { Module } from '@nestjs/common';
import { StockModule } from '../stock/stock.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { GoodsIssuesController } from './goods-issues.controller';
import { GoodsIssuesService } from './goods-issues.service';

@Module({
  imports: [StockModule, NotificationsModule, SerialsModule],
  controllers: [GoodsIssuesController],
  providers: [GoodsIssuesService],
  // The assistant's create_goods_issue tool posts issues through the same service.
  exports: [GoodsIssuesService],
})
export class GoodsIssuesModule {}
