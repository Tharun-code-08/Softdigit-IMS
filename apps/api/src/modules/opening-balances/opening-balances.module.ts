import { Module } from '@nestjs/common';
import { OpeningBalanceLedgerService } from './opening-balance-ledger.service';
import { OpeningBalancesController } from './opening-balances.controller';

@Module({
  controllers: [OpeningBalancesController],
  providers: [OpeningBalanceLedgerService],
  exports: [OpeningBalanceLedgerService],
})
export class OpeningBalancesModule {}
