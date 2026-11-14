import { Module } from '@nestjs/common';
import { TenantConfigModule } from '../../common/config/config.module';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';
import { DashboardLayoutService } from './dashboard-layout.service';
import { DashboardLayoutController } from './dashboard-layout.controller';

@Module({
  // DashboardLayoutService needs ConfigResolverService; without this import the
  // API fails at start-up ("Nest can't resolve dependencies of the DashboardLayoutService").
  imports: [TenantConfigModule],
  controllers: [DashboardController, DashboardLayoutController],
  providers: [DashboardService, DashboardLayoutService],
})
export class DashboardModule {}
