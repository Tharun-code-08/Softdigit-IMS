import { Module } from '@nestjs/common';
import { TenantConfigModule } from '../../common/config/config.module';
import { ExtensionsModule } from '../extensions/extensions.module';
import { MeConfigController } from './me-config.controller';
import { MeConfigService } from './me-config.service';

@Module({
  imports: [TenantConfigModule, ExtensionsModule],
  controllers: [MeConfigController],
  providers: [MeConfigService],
})
export class MeConfigModule {}
