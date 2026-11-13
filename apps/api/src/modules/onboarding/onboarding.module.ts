import { Module } from '@nestjs/common';
import { TenantConfigModule } from '../../common/config/config.module';
import { DataImportModule } from '../data-import/data-import.module';
import { DocumentSeriesModule } from '../document-series/document-series.module';
import { OpeningBalancesModule } from '../opening-balances/opening-balances.module';
import { RegionalSettingsModule } from '../regional-settings/regional-settings.module';
import { StockModule } from '../stock/stock.module';
import { OnboardingController } from './onboarding.controller';
import { OnboardingService } from './onboarding.service';
import { TenantConfigService } from './tenant-config.service';

@Module({
  imports: [TenantConfigModule, DataImportModule, DocumentSeriesModule, OpeningBalancesModule, RegionalSettingsModule, StockModule],
  controllers: [OnboardingController],
  providers: [OnboardingService, TenantConfigService],
})
export class OnboardingModule {}
