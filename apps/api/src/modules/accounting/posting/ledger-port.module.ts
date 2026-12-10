import { Global, Module } from '@nestjs/common';
import { LEDGER_PORT } from '../../../common/ledger-port/ledger-port';
import { AccountingPostingModule } from './accounting-posting.module';
import { StockLedgerAdapter } from './stock-ledger.adapter';

/**
 * Provides `LEDGER_PORT` to every module, so a stock module asks for the port and imports nothing from Accounting.
 * It is global on purpose: a module that injects the port never has to name this one. It is imported once, by
 * `AppModule`, so an app without the provider fails to start ("Nest can't resolve dependencies of ... LEDGER_PORT")
 * instead of letting stock documents post with no books behind them.
 *
 * `DocumentVoucherService` comes from `AccountingPostingModule` (one instance, not a second provider here).
 */
@Global()
@Module({
  imports: [AccountingPostingModule],
  providers: [StockLedgerAdapter, { provide: LEDGER_PORT, useExisting: StockLedgerAdapter }],
  exports: [LEDGER_PORT],
})
export class LedgerPortModule {}
