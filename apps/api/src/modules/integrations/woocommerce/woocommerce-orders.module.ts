import { Injectable, Module, type OnModuleInit } from '@nestjs/common';
import { WorkflowEngineModule } from '@/common/workflow-engine/workflow-engine.module';
import { ActionRegistry } from '@/common/workflow-engine/plugins/action-registry';
import { PrismaService } from '@/prisma/prisma.service';
import { SalesOrdersModule } from '../../sales-orders/sales-orders.module';
import { SalesOrdersService } from '../../sales-orders/sales-orders.service';
import { ConnectionsService } from '../connections.service';
import { IntegrationsModule } from '../integrations.module';
import { WooOrdersImportAction } from './woocommerce-orders-import.action';

/** Registers the WooCommerce orders import, which makes sales orders, with the connectors (#195). */
@Injectable()
export class WooCommerceOrdersRegistrar implements OnModuleInit {
  constructor(
    private readonly actions: ActionRegistry,
    private readonly prisma: PrismaService,
    private readonly connections: ConnectionsService,
    private readonly salesOrders: SalesOrdersService,
  ) {}

  onModuleInit(): void {
    this.actions.register(
      new WooOrdersImportAction({
        prisma: this.prisma,
        connections: (name) => this.connections.lookup(name),
        // The connections' HTTP client, so tests fake one place.
        http: () => this.connections.deps,
        salesOrders: this.salesOrders,
      }),
    );
  }
}

/**
 * Orders in from WooCommerce (#195). Its own module because the import makes
 * sales orders: the workflow engine cannot depend on the sales orders module.
 */
@Module({
  imports: [WorkflowEngineModule, IntegrationsModule, SalesOrdersModule],
  providers: [WooCommerceOrdersRegistrar],
})
export class WooCommerceOrdersModule {}
