import { Injectable, Module, type OnModuleInit } from '@nestjs/common';
import { TenantConfigModule } from '@/common/config/config.module';
import { ModuleAccessService } from '@/common/config/module-access.service';
import { WorkflowEngineModule } from '@/common/workflow-engine/workflow-engine.module';
import { ActionRegistry } from '@/common/workflow-engine/plugins/action-registry';
import { PrismaService } from '@/prisma/prisma.service';
import { AccountingModule } from '../../accounting/accounting.module';
import { BankAccountsService } from '../../accounting/banking/bank-accounts.service';
import { PaymentsModule } from '../../payments/payments.module';
import { PaymentsService } from '../../payments/payments.service';
import { ConnectionsService } from '../connections.service';
import { IntegrationsModule } from '../integrations.module';
import { RazorpayPaymentsImportAction } from './razorpay-payments-import.action';
import { RazorpayStatementImportAction } from './razorpay-statement-import.action';

/** Registers the Razorpay imports, which record payment receipts and bank statement lines, with the connectors (#195). */
@Injectable()
export class RazorpayPaymentsRegistrar implements OnModuleInit {
  constructor(
    private readonly actions: ActionRegistry,
    private readonly prisma: PrismaService,
    private readonly connections: ConnectionsService,
    private readonly payments: PaymentsService,
    private readonly bankAccounts: BankAccountsService,
    private readonly modules: ModuleAccessService,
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
    this.actions.register(
      new RazorpayStatementImportAction({
        prisma: this.prisma,
        connections: (name) => this.connections.lookup(name),
        http: () => this.connections.deps,
        bankAccounts: this.bankAccounts,
        modules: this.modules,
      }),
    );
  }
}

/**
 * Payments and the account's statement in from Razorpay (#195). Its own module because the imports
 * record payment receipts and bank statement lines: the workflow engine cannot depend on those modules.
 */
@Module({
  imports: [WorkflowEngineModule, IntegrationsModule, PaymentsModule, AccountingModule, TenantConfigModule],
  providers: [RazorpayPaymentsRegistrar],
})
export class RazorpayPaymentsModule {}
