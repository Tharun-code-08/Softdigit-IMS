import { BadRequestException, Injectable } from '@nestjs/common';
import { GlAccountType } from '@prisma/client';
import type {
  CostOfSaleFact,
  CustomerReturnReceivedFact,
  LandedCostPostedFact,
  LedgerPort,
  LedgerTx,
  StockAdjustedFact,
  StockCountedFact,
  StockIssuedFact,
  StockIssueReturnedFact,
  StockReceivedFact,
  StockRevaluedFact,
  StockTransferredFact,
  StockWrittenOffFact,
  SupplierReturnShippedFact,
} from '../../../common/ledger-port/ledger-port';
import { templateAccounts } from '../../../common/tax/document-tax';
import { DocumentVoucherService } from './document-voucher.service';
import { categoryStockAccountResolver } from './stock-category-accounts';
import {
  costOfSaleVoucher,
  customerReturnReceivedVoucher,
  landedCostPostedVoucher,
  stockAdjustedVoucher,
  stockCountedVoucher,
  stockIssuedVoucher,
  stockIssueReturnedVoucher,
  stockReceivedVoucher,
  stockRevaluedVoucher,
  stockTransferredVoucher,
  stockWrittenOffVoucher,
  supplierReturnShippedVoucher,
} from './stock-voucher-lines';

/**
 * The books' side of `LEDGER_PORT`: turns what Inventory says happened to stock into a ledger voucher
 * (`stock-voucher-lines.ts`) and posts it in the caller's transaction. Like every voucher it does nothing while the
 * company's books are not active, and a refusal (a closed period, a frozen account) is thrown, not caught, so the
 * stock document that announced it is rolled back with it.
 *
 * A fact that says how its value splits by product category (`byCategory` and friends) posts each mapped category's
 * share on its own stock account (`categoryStockAccountResolver`); anything unmapped stays on Stock In Hand.
 */
@Injectable()
export class StockLedgerAdapter implements LedgerPort {
  constructor(private readonly vouchers: DocumentVoucherService) {}

  async onStockReceived(tx: LedgerTx, fact: StockReceivedFact): Promise<void> {
    await this.vouchers.post(tx, stockReceivedVoucher(fact, categoryStockAccountResolver(tx, fact.shopId)));
  }

  async onStockIssued(tx: LedgerTx, fact: StockIssuedFact): Promise<void> {
    await this.vouchers.post(tx, stockIssuedVoucher(fact, categoryStockAccountResolver(tx, fact.shopId)));
  }

  async onStockIssueReturned(tx: LedgerTx, fact: StockIssueReturnedFact): Promise<void> {
    await this.vouchers.post(tx, stockIssueReturnedVoucher(fact, categoryStockAccountResolver(tx, fact.shopId)));
  }

  async onStockTransferred(tx: LedgerTx, fact: StockTransferredFact): Promise<void> {
    await this.vouchers.post(tx, stockTransferredVoucher(fact, categoryStockAccountResolver(tx, fact.fromShopId)));
  }

  async onStockCounted(tx: LedgerTx, fact: StockCountedFact): Promise<void> {
    await this.vouchers.post(tx, stockCountedVoucher(fact, categoryStockAccountResolver(tx, fact.shopId)));
  }

  async onStockWrittenOff(tx: LedgerTx, fact: StockWrittenOffFact): Promise<void> {
    await this.vouchers.post(tx, stockWrittenOffVoucher(fact, categoryStockAccountResolver(tx, fact.shopId)));
  }

  async onStockAdjusted(tx: LedgerTx, fact: StockAdjustedFact): Promise<void> {
    await this.vouchers.post(tx, stockAdjustedVoucher(fact, categoryStockAccountResolver(tx, fact.shopId)));
  }

  async onCostOfSale(tx: LedgerTx, fact: CostOfSaleFact): Promise<void> {
    await this.vouchers.post(tx, costOfSaleVoucher(fact, categoryStockAccountResolver(tx, fact.shopId)));
  }

  async onLandedCostPosted(tx: LedgerTx, fact: LandedCostPostedFact): Promise<void> {
    await this.vouchers.post(tx, landedCostPostedVoucher(fact, () => this.valuationAccount(tx, fact.companyId)));
  }

  /**
   * A revaluation asked for before the books went live and worked out after: the books never charged the outflows
   * recorded before that moment, so their shares must not move this month's profit. Stock In Hand still moves by the
   * whole difference (the stock did), against Temporary Opening, where every other pre-books balance came from.
   */
  async onStockRevalued(tx: LedgerTx, fact: StockRevaluedFact): Promise<void> {
    const shop = await tx.shop.findUnique({ where: { id: fact.shopId }, select: { companyId: true } });
    const books = shop?.companyId ? await tx.accountingSettings.findUnique({ where: { companyId: shop.companyId }, select: { activatedAt: true } }) : null;
    const liveSince = books?.activatedAt;
    const stockAccount = categoryStockAccountResolver(tx, fact.shopId);
    if (!liveSince || fact.queuedAt >= liveSince) {
      await this.vouchers.post(tx, stockRevaluedVoucher(fact, 'cost_of_goods_sold', stockAccount));
      return;
    }
    await this.vouchers.post(tx, stockRevaluedVoucher({ ...fact, shares: fact.shares.filter((s) => s.movedAt >= liveSince) }, 'temporary_opening', stockAccount));
  }

  async onCustomerReturnReceived(tx: LedgerTx, fact: CustomerReturnReceivedFact): Promise<void> {
    await this.vouchers.post(tx, customerReturnReceivedVoucher(fact, categoryStockAccountResolver(tx, fact.shopId)));
  }

  async onSupplierReturnShipped(tx: LedgerTx, fact: SupplierReturnShippedFact): Promise<void> {
    await this.vouchers.post(tx, supplierReturnShippedVoucher(fact, async () => (fact.taxTemplateId ? templateAccounts(tx, fact.taxTemplateId) : undefined), categoryStockAccountResolver(tx, fact.shopId)));
  }

  /** Where a landed cost charge with no account of its own is credited: the company's "Expenses Included In Valuation" account. */
  private async valuationAccount(tx: LedgerTx, companyId: string): Promise<string> {
    const account = await tx.glAccount.findFirst({ where: { companyId, accountType: GlAccountType.EXPENSES_INCLUDED_IN_VALUATION, isGroup: false, isActive: true }, select: { id: true } });
    if (!account) throw new BadRequestException('Choose the account each charge is credited to (there is no Expenses Included In Valuation account)');
    return account.id;
  }
}
