import { Module } from '@nestjs/common';
import { CacheModule } from '../../common/cache/cache.module';
import { SecretVaultModule } from '../secret-vault/secret-vault.module';
import { ConnectionsController } from './connections.controller';
import { ConnectionsService } from './connections.service';

@Module({
  imports: [CacheModule, SecretVaultModule],
  controllers: [ConnectionsController],
  providers: [ConnectionsService],
  exports: [ConnectionsService],
})
export class IntegrationsModule {}
