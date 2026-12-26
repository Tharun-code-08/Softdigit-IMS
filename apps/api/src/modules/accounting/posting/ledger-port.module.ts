import { Global, Module } from '@nestjs/common';
import { BILLING_PORT } from '../../../common/ledger-port/billing-port';
import { LEDGER_PORT } from '../../../common/ledger-port/ledger-port';
import { ComplianceModule } from '../../compliance/compliance.module';
import { AccountingPostingModule } from './accounting-posting.module';
import { PAYROLL_PORT } from '../../../common/ledger-port/payroll-port';
import { BillingAdapter } from './billing.adapter';
import { PayrollLedgerAdapter } from './payroll-ledger.adapter';
import { StockLedgerAdapter } from './stock-ledger.adapter';

/**
 * Provides `LEDGER_PORT` (stock facts) and `BILLING_PORT` (the counter sale's and the return's documents, and the
 * till's reads), and `PAYROLL_PORT` (runs and payments of the new payroll) to every module, so a stock, POS or returns module asks for the port and imports nothing from
 * Accounting or Compliance. It is global on purpose: a module that injects a port never has to name this one. It is
 * imported once, by `AppModule`, so an app without the provider fails to start ("Nest can't resolve dependencies of
 * ... LEDGER_PORT") instead of letting documents post with no books behind them.
 *
 * `DocumentVoucherService` comes from `AccountingPostingModule` and `GstRegistersService` from `ComplianceModule`
 * (one instance each, not second providers here).
 */
@Global()
@Module({
  imports: [AccountingPostingModule, ComplianceModule],
  providers: [
    StockLedgerAdapter,
    { provide: LEDGER_PORT, useExisting: StockLedgerAdapter },
    BillingAdapter,
    { provide: BILLING_PORT, useExisting: BillingAdapter },
    PayrollLedgerAdapter,
    { provide: PAYROLL_PORT, useExisting: PayrollLedgerAdapter },
  ],
  exports: [LEDGER_PORT, BILLING_PORT, PAYROLL_PORT],
})
export class LedgerPortModule {}
