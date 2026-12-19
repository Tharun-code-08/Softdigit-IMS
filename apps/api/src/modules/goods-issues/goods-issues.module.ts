import { SerialsModule } from '../serials/serials.module';
import { Module } from '@nestjs/common';
import { StockModule } from '../stock/stock.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { GoodsIssuesController } from './goods-issues.controller';
import { GoodsIssuesService } from './goods-issues.service';
import { GoodsIssueReturnsService } from './goods-issue-returns.service';

@Module({
  imports: [StockModule, NotificationsModule, SerialsModule],
  controllers: [GoodsIssuesController],
  providers: [GoodsIssuesService, GoodsIssueReturnsService],
  // The assistant's create_goods_issue tool posts issues through the same service.
  exports: [GoodsIssuesService, GoodsIssueReturnsService],
})
export class GoodsIssuesModule {}
