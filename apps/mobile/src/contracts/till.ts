/** The till: its sales, shifts and profiles (hooks/use-pos). */
import { amount, amounts, list, moment, one, previewLine, previewTotals, text, z, type Answer } from './shape';

const shift = z.object({
  id: text,
  status: text,
  posProfileId: z.nullable(text),
  businessDate: moment,
  openingCash: amount,
  salesCount: z.number(),
  /** By the way it was paid. */
  paymentTotals: z.nullable(amounts),
  cashSales: amount,
  cashRefunds: amount,
  expectedCash: amount,
  actualCash: z.nullable(amount),
  variance: amount,
  varianceReason: z.nullable(text),
  openedAt: moment,
  closedAt: z.nullable(moment),
  openedById: text,
  closedById: z.nullable(text),
  openedByName: z.nullable(text),
  closedByName: z.nullable(text),
  posProfile: z.nullable(z.object({ name: text })),
});

export const tillProfiles = list(
  'till.profiles',
  '/pos/profiles',
  z.object({
    id: text,
    name: text,
    shopId: text,
    paymentMethods: z.array(text),
    requiresShift: z.boolean(),
    isDefault: z.boolean(),
    isActive: z.boolean(),
    defaultCustomer: z.nullable(z.object({ id: text, customerName: text, customerCode: text })),
  }),
  'whole',
);
export const shiftList = list('till.shifts', '/pos/shifts', shift, 'whole');
export const shiftOne = one('till.shift', 'GET', '/pos/shifts/:id', shift);

export const tillPreview = one(
  'till.preview',
  'POST',
  '/pos/sales/preview',
  z.object({
    posProfileId: z.nullable(text),
    shiftRequired: z.boolean(),
    customer: z.object({ id: text, customerName: text }),
    currency: z.nullable(text),
    pricesIncludeTax: z.boolean(),
    placeOfSupply: z.nullable(text),
    lines: z.array(z.extend(previewLine, { productId: z.nullable(text), productCode: text, needsSerials: z.boolean() })),
    totals: previewTotals,
    shortfalls: z.array(z.object({ productId: text, productCode: text, needed: amount, available: amount })),
  }),
);
/** The bill of a sale, which the page prints or sends at once. */
export const tillSale = one(
  'till.sale',
  'POST',
  '/pos/sales',
  z.object({
    invoice: z.object({
      id: text,
      invoiceNumber: text,
      totalValue: amount,
      walkInName: z.nullable(text),
      walkInPhone: z.nullable(text),
      customer: z.object({ customerName: text, email: z.nullable(text) }),
    }),
  }),
);
/** The sales of one day. */
export const tillSales = list(
  'till.sales',
  '/pos/sales',
  z.object({
    id: text,
    invoiceNumber: text,
    createdAt: moment,
    totalValue: amount,
    creditedValue: amount,
    status: text,
    buyer: text,
    methods: z.array(text),
    till: z.nullable(z.object({ name: text })),
  }),
);
export type TillSaleAnswer = Answer<typeof tillSales>;
