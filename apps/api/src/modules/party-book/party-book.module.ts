import { Module } from '@nestjs/common';
import { CustomerBookController, SupplierBookController } from './party-book.controller';
import { PartyBookService } from './party-book.service';

/** B2.3a: more addresses and contacts for customers and suppliers. */
@Module({
  controllers: [CustomerBookController, SupplierBookController],
  providers: [PartyBookService],
  exports: [PartyBookService],
})
export class PartyBookModule {}
