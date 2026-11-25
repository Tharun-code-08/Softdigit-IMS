import { Module } from '@nestjs/common';
import { TenantConfigModule } from '../../common/config/config.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { ApiKeysController } from './api-keys.controller';
import { ApiKeysService } from './api-keys.service';

/** B6.2a: tenant API keys (module api-access). JwtAuthGuard authenticates requests carrying a key through ApiKeysService. */
@Module({
  imports: [PrismaModule, TenantConfigModule],
  controllers: [ApiKeysController],
  providers: [ApiKeysService],
  exports: [ApiKeysService],
})
export class ApiAccessModule {}
