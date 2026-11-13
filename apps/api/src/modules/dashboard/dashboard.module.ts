import { Module } from '@nestjs/common';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';
import { DashboardLayoutService } from './dashboard-layout.service';
import { DashboardLayoutController } from './dashboard-layout.controller';

@Module({
  controllers: [DashboardController, DashboardLayoutController],
  providers: [DashboardService, DashboardLayoutService],
})
export class DashboardModule {}
