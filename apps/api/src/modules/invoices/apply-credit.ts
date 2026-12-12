import { BadRequestException, ConflictException } from '@nestjs/common';
import { CreditNoteStatus, InvoiceStatus, Prisma } from '@prisma/client';
import { invoiceOpenBalance } from '../../common/utils/invoice-balance';
import { roundMoney } from '../../common/utils/money';
import { assertNoLiveDeferral } from '../accounting/deferred/deferred.service';
import { assertBaseCurrencyInvoice } from '../accounting/posting/document-fx';
import type { SettledInvoice } from './invoice-paid.event';

/**
 * Apply up to `amount` (default: all) of a credit note's unapplied credit to an
 * invoice's open balance. Both rows are updated only if unchanged since read, so a
 * concurrent payment or application can't double-settle; that surfaces as 409.
 * Returns the amount applied (0 when the invoice is already settled).
 */
export async function applyCreditToInvoice(
  tx: Prisma.TransactionClient,
  args: { creditNoteId: string; invoiceId: string; userId: string; amount?: Prisma.Decimal },
  /** Called inside the transaction when this credit settles the invoice in full. */
  onSettled?: (invoice: SettledInvoice) => Promise<void>,
): Promise<Prisma.Decimal> {
  const note = await tx.creditNote.findUniqueOrThrow({ where: { id: args.creditNoteId } });
  if (note.status === CreditNoteStatus.VOID) throw new BadRequestException('Cannot apply a voided credit note');
  const invoice = await tx.invoiceHeader.findUniqueOrThrow({ where: { id: args.invoiceId } });
  if (invoice.customerId !== note.customerId || invoice.shopId !== note.shopId) {
    throw new BadRequestException('Credit can only be applied to an invoice of the same customer and shop');
  }
  if (invoice.status === InvoiceStatus.VOID) throw new BadRequestException('Cannot apply credit to a voided invoice');
  await assertBaseCurrencyInvoice(tx, invoice, 'Credit');
  await assertNoLiveDeferral(tx, invoice, 'Credit');
  const available = roundMoney(new Prisma.Decimal(note.amount).sub(note.appliedAmt));
  const open = invoiceOpenBalance(invoice);
  const wanted = args.amount ?? available;
  if (wanted.gt(available)) throw new BadRequestException(`Only ${available.toString()} of this credit note is unapplied`);
  const applied = Prisma.Decimal.min(wanted, open);
  if (applied.lte(0)) return new Prisma.Decimal(0);

  const credited = roundMoney(new Prisma.Decimal(invoice.creditedValue).add(applied));
  const settled = new Prisma.Decimal(invoice.paidValue).add(credited).gte(invoice.totalValue);
  const inv = await tx.invoiceHeader.updateMany({
    where: { id: invoice.id, paidValue: invoice.paidValue, creditedValue: invoice.creditedValue },
    data: {
      creditedValue: credited,
      status: settled ? InvoiceStatus.PAID : InvoiceStatus.PARTIALLY_PAID,
      updatedById: args.userId,
    },
  });
  const cn = await tx.creditNote.updateMany({
    where: { id: note.id, appliedAmt: note.appliedAmt },
    data: {
      appliedAmt: roundMoney(new Prisma.Decimal(note.appliedAmt).add(applied)),
      status: new Prisma.Decimal(note.appliedAmt).add(applied).gte(note.amount) ? CreditNoteStatus.APPLIED : note.status,
      updatedById: args.userId,
    },
  });
  if (inv.count !== 1 || cn.count !== 1) throw new ConflictException('Invoice or credit note changed concurrently; retry');
  if (settled && onSettled) await onSettled(invoice);
  return applied;
}
