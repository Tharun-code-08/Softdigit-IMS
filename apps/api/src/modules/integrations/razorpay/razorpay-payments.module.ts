import { Injectable, Module, type OnModuleInit } from '@nestjs/common';
import { WorkflowEngineModule } from '@/common/workflow-engine/workflow-engine.module';
import { ActionRegistry } from '@/common/workflow-engine/plugins/action-registry';
import { PrismaService } from '@/prisma/prisma.service';
import { PaymentsModule } from '../../payments/payments.module';
import { PaymentsService } from '../../payments/payments.service';
import { ConnectionsService } from '../connections.service';
import { IntegrationsModule } from '../integrations.module';
import { RazorpayPaymentsImportAction } from './razorpay-payments-import.action';

/** Registers the Razorpay payments import, which records payment receipts, with the connectors (#195). */
@Injectable()
export class RazorpayPaymentsRegistrar implements OnModuleInit {
  constructor(
    private readonly actions: ActionRegistry,
    private readonly prisma: PrismaService,
    private readonly connections: ConnectionsService,
    private readonly payments: PaymentsService,
  ) {}

  onModuleInit(): void {
    this.actions.register(
      new RazorpayPaymentsImportAction({
        prisma: this.prisma,
        connections: (name) => this.connections.lookup(name),
        // The connections' HTTP client, so tests fake one place.
        http: () => this.connections.deps,
        payments: this.payments,
      }),
    );
  }
}

/**
 * Payments in from Razorpay (#195). Its own module because the import records payment receipts:
 * the workflow engine cannot depend on the payments module.
 */
@Module({
  imports: [WorkflowEngineModule, IntegrationsModule, PaymentsModule],
  providers: [RazorpayPaymentsRegistrar],
})
export class RazorpayPaymentsModule {}
