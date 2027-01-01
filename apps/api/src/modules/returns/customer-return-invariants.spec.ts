import { BadRequestException } from '@nestjs/common';
import { GstSupplyType, InvoiceStatus, Prisma, ReturnStatus, RoleName } from '@prisma/client';
import type { ReturnBill, ReturnBillLine } from '../../common/ledger-port/billing-port';
import { billingPortStub } from '../../common/ledger-port/billing-port.testing';
import { ledgerPortStub } from '../../common/ledger-port/ledger-port.testing';
import type { RequestUser } from '../../common/types/request-user';
import { roundMoney } from '../../common/utils/money';
import { computeSalesOrderLineTotals } from '../../common/utils/sales-order-gst';
import { billAvailability } from './bill-return';
import { ReturnsService } from './returns.service';

/**
 * Whatever is returned, noted and voided on a bill, and in whatever order, the books must never give back more than was
 * billed, and what is left must always be returnable. The same seeds run every time, so a failure names its seed.
 */

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const ZERO = D(0);
const user: RequestUser = { id: 'u1', email: 'u@example.com', role: RoleName.ADMIN, shopId: 'shop-1', companyId: 'co-1', tenantShopIds: ['shop-1'], permissions: [] };

type Rand = () => number;
function random(seed: number): Rand {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T>(rnd: Rand, from: T[]) => from[Math.floor(rnd() * from.length)];
const upTo = (rnd: Rand, n: number) => 1 + Math.floor(rnd() * n);
const total = <T>(rows: T[], of: (row: T) => Prisma.Decimal.Value) => rows.reduce((sum, row) => sum.add(of(row)), ZERO);

type Tax = { gst: number; cessRate: number; cessPerUnit: number };
const TAXES: Tax[] = [
  { gst: 0, cessRate: 0, cessPerUnit: 0 },
  { gst: 5, cessRate: 0, cessPerUnit: 0 },
  { gst: 18, cessRate: 0, cessPerUnit: 0 },
  { gst: 18, cessRate: 12, cessPerUnit: 0 },
  { gst: 28, cessRate: 1, cessPerUnit: 0 },
  { gst: 12, cessRate: 0, cessPerUnit: 0.75 },
  { gst: 18, cessRate: 5, cessPerUnit: 2 },
];
const PRICES = [12.34, 99.99, 100, 250.5, 1000];

/** One line as it was billed, and the GST it was charged. */
function soldLine(lineNo: number, productId: string, quantity: number, price: number, tax: Tax, inclusive: boolean) {
  const t = computeSalesOrderLineTotals(
    { quantity, unitPrice: price, cgstRate: tax.gst / 2, sgstRate: tax.gst / 2, igstRate: 0, cessRate: tax.cessRate, cessPerUnit: tax.cessPerUnit, pricesIncludeTax: inclusive },
    GstSupplyType.INTRA_STATE,
  );
  const taxed = t.taxAmount.gt(0);
  const line = {
    lineNo,
    productId,
    isService: false,
    description: productId,
    uom: 'NOS',
    quantity: D(quantity),
    netUnitPrice: roundMoney(inclusive ? t.lineValue : t.taxable).div(quantity),
    cgstRate: D(taxed ? tax.gst / 2 : 0),
    sgstRate: D(taxed ? tax.gst / 2 : 0),
    igstRate: ZERO,
    cessRate: D(taxed ? tax.cessRate : 0),
    cessPerUnit: D(taxed ? tax.cessPerUnit : 0),
    cessAmount: taxed ? t.cessAmount : ZERO,
  } as ReturnBillLine;
  return { line, gst: taxed ? t.gstAmount : ZERO };
}

/** A return line as the database would hold it: money to the paisa. */
const saved = (item: any) => ({
  productId: item.productId as string,
  billLineNo: (item.billLineNo ?? null) as number | null,
  quantity: D(item.quantity),
  unitPrice: roundMoney(D(item.unitPrice)),
  taxableValue: roundMoney(D(item.taxableValue)),
  lineValue: roundMoney(D(item.lineValue)),
  cessAmount: roundMoney(D(item.cessAmount)),
  gst: roundMoney(D(item.cgstAmount)).add(roundMoney(D(item.sgstAmount))).add(roundMoney(D(item.igstAmount))),
});
type Saved = ReturnType<typeof saved>;
type Note = ReturnBill['credited'][number];

function world(rnd: Rand, products: string[]) {
  const inclusive = rnd() < 0.5;
  const taxes: Record<string, Tax> = { p1: pick(rnd, TAXES), p2: pick(rnd, TAXES) };
  const sold = products.map((productId, at) => soldLine(at + 1, productId, upTo(rnd, 6), pick(rnd, PRICES), taxes[productId], inclusive));
  const lines = sold.map((s) => s.line);
  const notes: Note[] = [];
  const posted: Saved[] = [];
  const drafts: Saved[][] = [];

  const bill = () =>
    ({
      id: 'inv-1', invoiceNumber: 'INV-1', invoiceDate: new Date('2026-12-01'), shopId: 'shop-1', customerId: 'cust-1', salesOrderId: null, deliveryNoteId: null,
      status: InvoiceStatus.PAID, pricesIncludeTax: inclusive, supplyType: GstSupplyType.INTRA_STATE, totalValue: ZERO, paidValue: ZERO, openBalance: ZERO,
      refusal: null, credited: [...notes], lines,
    }) as unknown as ReturnBill;

  const db = {
    customer: { findUnique: async () => ({ shopId: 'shop-1' }) },
    customerReturnItem: {
      findMany: async ({ where }: any) => {
        const row = (status: ReturnStatus) => (item: Saved) => ({ ...item, header: { status } });
        const held = where.header.status === ReturnStatus.POSTED ? [] : drafts.flat().map(row(ReturnStatus.DRAFT));
        return [...posted.map(row(ReturnStatus.POSTED)), ...held];
      },
    },
  };
  const billing = billingPortStub();
  billing.billForReturn.mockImplementation((async () => bill()) as never);
  const service = new ReturnsService({} as any, {} as any, {} as any, {} as any, {} as any, { get: jest.fn() } as any, {} as any, {} as any, {} as any, {} as any, ledgerPortStub() as never, billing as never) as any;

  const work = (items: object[], opts: object = {}) => service.workOutReturn(db, user, 'shop-1', { customerId: 'cust-1', invoiceId: 'inv-1', items }, opts);
  const make = async (item: object): Promise<Saved[]> => (await work([item])).items.map(saved);
  const post = async (draft: Saved[]) => {
    const again = draft.map((d) => ({ productId: d.productId, quantity: d.quantity.toNumber(), unitPrice: d.unitPrice.toNumber(), billLineNo: d.billLineNo }));
    const worked = await work(again, { postedOnly: true });
    service.assertStillWithinBill(draft, worked.most, worked.rounding, inclusive);
    posted.push(...draft);
  };

  const worth = (item: Saved) => (inclusive ? item.lineValue : item.taxableValue);
  const billedValue = (line: ReturnBillLine) => roundMoney(D(line.netUnitPrice).mul(line.quantity));
  const availability = () =>
    billAvailability(
      bill(),
      [...posted.map((item) => ({ item, posted: true })), ...drafts.flat().map((item) => ({ item, posted: false }))].map(({ item, posted: done }) => ({
        productId: item.productId, billLineNo: item.billLineNo, quantity: item.quantity, value: worth(item), cess: item.cessAmount, posted: done,
      })),
    );

  /** What of a product, or of the whole bill, was billed, noted and returned. */
  const sums = (productId?: string) => {
    const its = (row: { productId: string | null }) => productId === undefined || row.productId === productId;
    return {
      billed: total(lines.filter(its), billedValue),
      billedCess: total(lines.filter(its), (line) => line.cessAmount),
      billedGst: total(sold.filter((s) => its(s.line)), (s) => s.gst),
      noted: total(notes.filter(its), (note) => note.value),
      notedCess: total(notes.filter(its), (note) => note.cessAmount),
      returned: total(posted.filter(its), worth),
      returnedCess: total(posted.filter(its), (item) => item.cessAmount),
      returnedGst: total(posted.filter(its), (item) => item.gst),
    };
  };

  /** A paisa a saved line, and one over. */
  const slack = () => D('0.01').mul(posted.length + 1);

  const overCredits = (): string[] => {
    const all = sums();
    const found: string[] = [];
    if (all.returned.add(all.noted).gt(all.billed.add(slack()))) found.push(`value ${all.returned}+${all.noted} of ${all.billed}`);
    if (all.returnedCess.add(all.notedCess).gt(all.billedCess.add(slack().mul(2)))) found.push(`cess ${all.returnedCess}+${all.notedCess} of ${all.billedCess}`);
    if (all.returnedGst.gt(all.billedGst.add(slack().mul(2)))) found.push(`GST ${all.returnedGst} of ${all.billedGst}`);
    for (const line of lines) {
      const own = posted.filter((item) => item.billLineNo === line.lineNo);
      if (total(own, worth).gt(billedValue(line).add(slack()))) found.push(`line ${line.lineNo} value ${total(own, worth)} of ${billedValue(line)}`);
      for (const item of own) {
        const most = D(line.cessAmount).mul(item.quantity).div(line.quantity);
        if (item.cessAmount.gt(most.add('0.02'))) found.push(`line ${line.lineNo} gives back cess ${item.cessAmount} on ${item.quantity}, charged ${most}`);
      }
    }
    return found;
  };

  return { inclusive, lines, notes, posted, drafts, make, post, availability, sums, slack, overCredits, billedValue };
}

const refusal = (error: unknown) => {
  if (error instanceof BadRequestException) return error.message;
  throw error;
};

describe('customer returns never give back more than was billed', () => {
  it('over returns, drafts, notes and voided notes in any order, and always lets the rest come back', async () => {
    const failures: string[] = [];
    for (let seed = 1; seed <= 400 && failures.length < 5; seed++) {
      const rnd = random(seed);
      const w = world(rnd, ['p1', pick(rnd, ['p1', 'p2']), ...(rnd() < 0.5 ? [pick(rnd, ['p1', 'p2'])] : [])]);
      /** Something was credited below its price, so not all of the bill need come back. */
      let reduced = false;
      const check = (step: string) => {
        for (const found of w.overCredits()) failures.push(`seed ${seed} (${w.inclusive ? 'inclusive' : 'exclusive'}) after ${step}: ${found}`);
      };

      for (let step = 0; step < 10; step++) {
        const roll = rnd();
        if (roll < 0.55) {
          const open = w.availability().filter((row) => row.remaining.gt(0));
          if (!open.length) continue;
          const row = pick(rnd, open);
          const lineless = rnd() < 0.2;
          const cheaper = rnd() < 0.25;
          const full = roundMoney(D(row.line.netUnitPrice));
          const unitPrice = (cheaper ? roundMoney(full.div(2)) : full).toNumber();
          const quantity = upTo(rnd, row.remaining.toNumber());
          const productId = row.line.productId as string;
          try {
            const draft = await w.make(lineless ? { productId, quantity, unitPrice } : { productId, quantity, billLineNo: row.line.lineNo, ...(cheaper ? { unitPrice } : {}) });
            // Without its line a unit may be priced as a cheaper one.
            if (cheaper || lineless) reduced = true;
            if (rnd() < 0.3) w.drafts.push(draft);
            else await w.post(draft);
          } catch (error) {
            refusal(error);
          }
        } else if (roll < 0.75) {
          const productId = pick(rnd, [...new Set(w.lines.map((line) => line.productId as string))]);
          const has = w.sums(productId);
          const left = has.billed.sub(has.noted).sub(has.returned);
          if (left.lt(1)) continue;
          const value = roundMoney(left.mul(0.05 + rnd() * 0.5));
          const proportional = roundMoney(value.mul(has.billedCess).div(has.billed));
          const cessLeft = has.billedCess.sub(has.notedCess).sub(has.returnedCess);
          const cessAmount = rnd() < 0.5 ? ZERO : Prisma.Decimal.max(Prisma.Decimal.min(proportional, cessLeft), 0);
          w.notes.push({ productId, description: productId, value, cessAmount });
        } else if (roll < 0.8) {
          if (w.notes.shift() && w.posted.length) reduced = true;
        } else {
          const draft = w.drafts.shift();
          // A draft that no longer fits what is left is refused, and dropped.
          if (draft) await w.post(draft).catch(refusal);
        }
        check(`step ${step}`);
      }

      w.drafts.length = 0;
      for (const { line, remaining } of w.availability()) {
        if (remaining.lte(0)) continue;
        try {
          await w.post(await w.make({ productId: line.productId, quantity: remaining.toNumber(), billLineNo: line.lineNo }));
        } catch (error) {
          failures.push(`seed ${seed}: the rest of line ${line.lineNo} was refused: ${refusal(error)}`);
        }
      }
      check('returning the rest');
      const all = w.sums();
      if (!reduced && all.returned.add(all.noted).lt(all.billed.sub(w.slack()))) {
        failures.push(`seed ${seed}: everything came back, yet only ${all.returned}+${all.noted} of ${all.billed} was credited`);
      }
    }
    expect(failures).toEqual([]);
  }, 60_000);

  it('a note on one product changes nothing about what another gives back', async () => {
    const failures: string[] = [];
    for (let seed = 1; seed <= 300 && failures.length < 5; seed++) {
      const rnd = random(1000 + seed);
      const w = world(rnd, ['p1', 'p1', 'p2']);
      // Part of the first line has already come back, sometimes below its price.
      const first = w.lines[0];
      const cheaper = rnd() < 0.5;
      await w.post(
        await w.make({
          productId: 'p1', billLineNo: 1, quantity: upTo(rnd, Number(first.quantity)),
          ...(cheaper ? { unitPrice: roundMoney(D(first.netUnitPrice).div(2)).toNumber() } : {}),
        }),
      );
      const rest = async () => {
        const open = w.availability().filter((row) => row.line.productId === 'p1' && row.remaining.gt(0));
        const drafts: Saved[] = [];
        for (const row of open) drafts.push(...(await w.make({ productId: 'p1', billLineNo: row.line.lineNo, quantity: row.remaining.toNumber() })));
        return drafts;
      };
      const before = await rest();
      const has = w.sums('p2');
      const value = roundMoney(has.billed.mul(0.05 + rnd() * 0.9));
      const cessAmount = rnd() < 0.5 ? ZERO : roundMoney(value.mul(has.billedCess).div(has.billed));
      w.notes.push({ productId: 'p2', description: 'p2', value, cessAmount });
      const after = await rest();

      before.forEach((was, at) => {
        for (const key of ['taxableValue', 'lineValue', 'cessAmount', 'gst'] as const) {
          if (after[at][key].sub(was[key]).abs().gt('0.02')) failures.push(`seed ${seed}: p1 ${key} was ${was[key]}, with a note on p2 ${after[at][key]}`);
        }
      });
    }
    expect(failures).toEqual([]);
  }, 60_000);
});
