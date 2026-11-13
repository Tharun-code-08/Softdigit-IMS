import { Module } from '@nestjs/common';
import { TenantConfigModule } from '../../common/config/config.module';
import { RegionalSettingsController } from './regional-settings.controller';
import { RegionalSettingsService } from './regional-settings.service';

@Module({ imports: [TenantConfigModule], controllers: [RegionalSettingsController], providers: [RegionalSettingsService], exports: [RegionalSettingsService] })
export class RegionalSettingsModule {}
