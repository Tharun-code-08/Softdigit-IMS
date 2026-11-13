import { Module } from '@nestjs/common';
import { CacheModule } from '../../common/cache/cache.module';
import { SecretVaultModule } from '../secret-vault/secret-vault.module';
import { ConnectionsController } from './connections.controller';
import { ConnectionsService } from './connections.service';
import { ConnectorExecutionsController } from './connector-executions.controller';
import { ConnectorExecutionsService } from './connector-executions.service';
import { IntegrationSyncsController } from './integration-syncs.controller';
import { IntegrationSyncsService } from './integration-syncs.service';

@Module({
  imports: [CacheModule, SecretVaultModule],
  controllers: [ConnectionsController, ConnectorExecutionsController, IntegrationSyncsController],
  providers: [ConnectionsService, ConnectorExecutionsService, IntegrationSyncsService],
  exports: [ConnectionsService],
})
export class IntegrationsModule {}
