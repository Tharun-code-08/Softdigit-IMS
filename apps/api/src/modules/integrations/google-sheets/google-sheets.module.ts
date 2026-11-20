import { Injectable, Module, type OnModuleInit } from '@nestjs/common';
import { ConfigResolverService } from '@/common/config/config-resolver.service';
import { TenantConfigModule } from '@/common/config/config.module';
import { WorkflowEngineModule } from '@/common/workflow-engine/workflow-engine.module';
import { ActionRegistry } from '@/common/workflow-engine/plugins/action-registry';
import { PrismaService } from '@/prisma/prisma.service';
import { ProductsModule } from '../../products/products.module';
import { ProductsService } from '../../products/products.service';
import { ConnectionsService } from '../connections.service';
import { IntegrationsModule } from '../integrations.module';
import { SheetsProductsImportAction } from './google-sheets-products-import.action';

/** Registers the Google Sheets product import, which creates and updates products, with the connectors (#195). */
@Injectable()
export class GoogleSheetsProductsRegistrar implements OnModuleInit {
  constructor(
    private readonly actions: ActionRegistry,
    private readonly prisma: PrismaService,
    private readonly connections: ConnectionsService,
    private readonly products: ProductsService,
    private readonly config: ConfigResolverService,
  ) {}

  onModuleInit(): void {
    this.actions.register(
      new SheetsProductsImportAction({
        prisma: this.prisma,
        connections: (name) => this.connections.lookup(name),
        // The connections' HTTP client, so tests fake one place.
        http: () => this.connections.deps,
        products: this.products,
        config: this.config,
      }),
    );
  }
}

/**
 * Products in from Google Sheets (#195). Its own module because the import creates products: the
 * workflow engine cannot depend on the products module. The invoice and stock syncs, which only
 * read, are the workflow engine's own actions.
 */
@Module({
  imports: [WorkflowEngineModule, IntegrationsModule, ProductsModule, TenantConfigModule],
  providers: [GoogleSheetsProductsRegistrar],
})
export class GoogleSheetsModule {}
