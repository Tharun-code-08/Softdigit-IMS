import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type InvoiceStatus, type SupplierBillStatus } from '@prisma/client';
import type { RequestUser } from '@/common/types/request-user';
import { baseCurrencyFor } from '@/common/utils/base-currency';
import { invoiceOpenBalance, supplierBillOpenBalance } from '@/common/utils/invoice-balance';
import { requireCompanyId } from '@/common/utils/shop-scope';
import { InvoicesService } from '@/modules/invoices/invoices.service';
import { SupplierBillsService } from '@/modules/supplier-bills/supplier-bills.service';
import { PrismaService } from '@/prisma/prisma.service';
import { PartyFinderService } from './party-finder.service';
import { looksLikeShopId } from './shop-ref';
import { billsNumbered, matchPayment, type Payable } from './write/payment-match';

/** Who owes on it: a customer on an invoice, or the company itself to a supplier. */
export type OwedSide = 'customer' | 'supplier';

export type OwedBill = Payable & {
  number: string;
  /** The supplier's own number on a supplier bill. */
  theirNumber: string | null;
  partyId: string;
  party: string | null;
  status: string;
  shopId: string;
  shop: string | null;
  /** The currency its amounts are in. */
  currency: string;
  date: Date | null;
  dueDate: Date | null;
};

export type BillSaid = { id?: string; number?: string; party?: string; amount?: Prisma.Decimal };
type Question = { clarify: string; candidates?: Array<{ id: string; number?: string; name?: string }> };
export type BillMeant = { bill: OwedBill } | Question;

type Money = Prisma.Decimal;
type InvoiceLike = {
  id: string; invoiceNumber: string; status: InvoiceStatus; totalValue: Money; paidValue: Money; creditedValue: Money; currency: string | null; fxRateUsed: Money | null;
  shopId: string; customerId: string; customer: { customerName: string } | null; walkInName: string | null; invoiceDate: Date; dueDate: Date | null;
};
type SupplierBillLike = {
  id: string; billNumber: string; supplierInvoiceNumber: string | null; status: SupplierBillStatus; totalValue: Money; paidValue: Money; debitedValue: Money; tdsAmount: Money; currency: string | null; fxRateUsed: Money | null;
  shopId: string; supplierId: string; supplier: { supplierName: string } | null; purchaseOrder?: { oneTimeSupplierName?: string | null } | null; billDate: Date; dueDate: Date | null;
};

const WORDS = { customer: 'invoice', supplier: 'supplier bill' } as const;
/** The most a page of a list holds. A number of digits alone also finds the bills of people with those digits in their phone number. */
const PAGE = 100;
/** Bills that are asked about by name. */
const MOST_ASKED = 5;

/** "₹1,200.50", or "USD 1,200.50" for another currency. */
export function amountText(value: Prisma.Decimal.Value, currency?: string | null): string {
  const n = Number(new Prisma.Decimal(value).toFixed(2));
  const text = n.toLocaleString('en-IN', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
  return !currency || currency === 'INR' ? `₹${text}` : `${currency} ${text}`;
}

/** A name as one line: a draft says one thing on each line, and a name must not add one of its own. */
export const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** "12 December 2026", for a day kept as UTC midnight or written YYYY-MM-DD. */
export const dayText = (day: Date | string): string =>
  new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(typeof day === 'string' ? new Date(`${day}T00:00:00Z`) : day);

/**
 * Finds the one invoice or supplier bill that a person means, by its number or by whose it is, in the shops they may act in. What is not
 * sure is asked, never guessed: money is held against the bill that is found here.
 */
@Injectable()
export class OwedBillsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly invoices: InvoicesService,
    private readonly bills: SupplierBillsService,
    private readonly parties: PartyFinderService,
  ) {}

  async meant(user: RequestUser, side: OwedSide, said: BillSaid): Promise<BillMeant> {
    const word = WORDS[side];
    if (said.id) {
      const bill = looksLikeShopId(said.id) ? await this.byId(user, side, said.id) : null;
      return bill ? { bill } : { clarify: `That ${word} cannot be opened. Ask the person for its number.` };
    }
    const party = said.party ? await this.partyMeant(user, side, said.party) : null;
    if (party && 'clarify' in party) return party;
    if (said.number) return this.numbered(user, side, said.number, party);
    if (!party) return { clarify: `Ask which ${word} it is about: its number, or the name of the ${side}.` };

    const unpaid = await this.read(user, side, { ...(side === 'customer' ? { customer_id: party.id } : { supplier_id: party.id }), unpaid: true });
    // There may be more than one page, and then another bill may fit as well.
    if (unpaid.length >= PAGE) return { clarify: `${party.name} has ${PAGE} unpaid bills or more. Ask the person for the number of the ${word}.` };
    const match = matchPayment(unpaid, said.amount);
    if ('bill' in match) return { bill: match.bill };
    if (match.ask === 'nothing-open') return { clarify: side === 'customer' ? `${party.name} has no unpaid invoice. Tell the person that.` : `Nothing is owed to ${party.name} on a supplier bill. Tell the person that.` };
    if (match.ask === 'too-much') return { ...this.choices(match.bills), clarify: `${amountText(said.amount!, match.bills[0]!.currency)} is more than is owed on one bill of ${party.name}: ${this.listed(match.bills)}. ${BILL_BY_BILL}` };
    return { ...this.choices(match.bills), clarify: `${party.name} has several unpaid bills: ${this.listed(match.bills)}. Ask the person which one is meant, showing these, and then give its ${side === 'customer' ? 'invoice_id' : 'bill_id'}.` };
  }

  private async numbered(user: RequestUser, side: OwedSide, number: string, party: { id: string; name: string } | null): Promise<BillMeant> {
    const word = WORDS[side];
    let found = billsNumbered(await this.read(user, side, { search: number }), number);
    // "INV-42" for INV-0042: the list looks for the text as it is.
    const figure = /(\d+)\D*$/.exec(number)?.[1]?.replace(/^0+(?=\d)/, '');
    if (!found.length && figure && figure !== number) found = billsNumbered(await this.read(user, side, { search: figure }), number);
    if (!found.length) return { clarify: `No ${word} numbered "${number}" was found. Ask the user to check the number.` };
    const theirs = party ? found.filter((bill) => bill.partyId === party.id) : found;
    if (!theirs.length) return { clarify: `${found[0]!.number} is a bill of ${found[0]!.party ?? 'somebody else'}, not of ${party!.name}. Ask the person which of the two is right.` };
    if (theirs.length === 1) return { bill: theirs[0]! };
    return { ...this.choices(theirs), clarify: `"${number}" matches ${theirs.length} bills (${this.listed(theirs)}). Ask which one, and then give its ${side === 'customer' ? 'invoice_id' : 'bill_id'}.` };
  }

  private async partyMeant(user: RequestUser, side: OwedSide, said: string): Promise<{ id: string; name: string } | Question> {
    if (side === 'customer') {
      const found = await this.parties.customer(user, said);
      return 'clarify' in found ? found : { id: found.id, name: found.customerName };
    }
    const found = await this.parties.supplier(user, said);
    if (!found) return { clarify: `No supplier is named "${said}". Ask the person for the name, or for the number of the bill.` };
    return 'clarify' in found ? found : { id: found.id, name: found.supplierName };
  }

  private async byId(user: RequestUser, side: OwedSide, id: string): Promise<OwedBill | null> {
    try {
      const [bill] = await this.shown(user, side === 'customer' ? [fromInvoice(await this.invoices.get(user, id))] : [fromSupplierBill(await this.bills.get(user, id))]);
      return bill ?? null;
    } catch (err) {
      if (err instanceof NotFoundException || err instanceof ForbiddenException) return null;
      throw err;
    }
  }

  private async read(user: RequestUser, side: OwedSide, query: { search?: string; customer_id?: string; supplier_id?: string; unpaid?: boolean }): Promise<OwedBill[]> {
    const rows = side === 'customer' ? (await this.invoices.list(user, { ...query, take: PAGE })).data.map(fromInvoice) : (await this.bills.list(user, { ...query, take: PAGE })).data.map(fromSupplierBill);
    return this.shown(user, rows);
  }

  /** With the names of their shops, and in the currency they are really in: one without a rate is in the company's own. */
  private async shown(user: RequestUser, rows: OwedBill[]): Promise<OwedBill[]> {
    if (!rows.length) return [];
    const shopIds = [...new Set(rows.map((row) => row.shopId))];
    const [base, shops] = await Promise.all([
      baseCurrencyFor(this.prisma, requireCompanyId(user)),
      this.prisma.shop.findMany({ where: { id: { in: shopIds } }, select: { id: true, shopName: true } }),
    ]);
    const nameOf = new Map(shops.map((shop) => [shop.id, oneLine(shop.shopName)]));
    return rows.map((row) => {
      const foreign = row.foreign && row.currency !== base;
      return { ...row, foreign, currency: foreign ? row.currency : base, party: row.party && oneLine(row.party), theirNumber: row.theirNumber && oneLine(row.theirNumber), shop: nameOf.get(row.shopId) ?? null };
    });
  }

  private listed(bills: readonly OwedBill[]): string {
    const severalShops = new Set(bills.map((bill) => bill.shopId)).size > 1;
    const named = bills.slice(0, MOST_ASKED).map((bill) => {
      const about = [bill.party && `of ${bill.party}`, `${amountText(bill.open, bill.currency)} open`, bill.date && dayText(bill.date), severalShops && bill.shop].filter(Boolean).join(', ');
      return `${bill.number} (${about})`;
    });
    return `${named.join('; ')}${bills.length > MOST_ASKED ? `; and ${bills.length - MOST_ASKED} more` : ''}`;
  }

  private choices(bills: readonly OwedBill[]): { candidates: Array<{ id: string; number: string }> } {
    return { candidates: bills.slice(0, MOST_ASKED).map(({ id, number }) => ({ id, number })) };
  }
}

/** Said when one paper pays more than one bill has open. */
export const BILL_BY_BILL = 'One draft pays one bill: tell the person to record it bill by bill, or as a payment entry on the website.';

/** `foreign` is settled by `shown`: here it only says that the row keeps a rate. */
const fromInvoice = (row: InvoiceLike): OwedBill => ({
  id: row.id, number: row.invoiceNumber, numbers: [row.invoiceNumber], theirNumber: null, partyId: row.customerId, party: row.walkInName ?? row.customer?.customerName ?? null,
  status: row.status, open: invoiceOpenBalance(row), currency: row.currency ?? '', foreign: Boolean(row.currency && row.fxRateUsed != null), shopId: row.shopId, shop: null, date: row.invoiceDate ?? null, dueDate: row.dueDate ?? null,
});

const fromSupplierBill = (row: SupplierBillLike): OwedBill => ({
  id: row.id, number: row.billNumber, numbers: [row.billNumber, row.supplierInvoiceNumber], theirNumber: row.supplierInvoiceNumber, partyId: row.supplierId, party: row.purchaseOrder?.oneTimeSupplierName ?? row.supplier?.supplierName ?? null,
  status: row.status, open: supplierBillOpenBalance(row), currency: row.currency ?? '', foreign: Boolean(row.currency && row.fxRateUsed != null), shopId: row.shopId, shop: null, date: row.billDate ?? null, dueDate: row.dueDate ?? null,
});
