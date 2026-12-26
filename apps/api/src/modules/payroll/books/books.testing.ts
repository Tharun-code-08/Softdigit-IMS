import { Prisma } from '@prisma/client';
import { type BookedKind, type BookedLine, type BookedSlip } from './salary-amounts';
import type { ShopDays } from './shop-days';

/** Payslips for the specs of the books. */
const D = (amount: Prisma.Decimal.Value) => new Prisma.Decimal(amount);
const EARNINGS: readonly BookedKind[] = [
  'BASIC', 'DEARNESS', 'HOUSE_RENT', 'TRAVEL', 'COMMISSION', 'BONUS', 'SPECIAL', 'OTHER', 'BILL_REFUND', 'EXTRA_TIME', 'HOLIDAY_WORK', 'ARREARS_BY_HAND', 'ARREARS', 'LEAVE_PAID_OUT', 'NOTICE_PAY', 'GRATUITY',
];
export const booked = (kind: BookedKind, amount: Prisma.Decimal.Value, componentId: string | null = null, detail: unknown = null): BookedLine =>
  ({ kind, type: EARNINGS.includes(kind) ? 'EARNING' : 'DEDUCTION', componentId, amount: D(amount), detail });
/** `company`: PF, ESI and welfare fund that the company pays. */
export const slipOf = (employeeId: string, net: Prisma.Decimal.Value, lines: BookedLine[], [pf, esi, welfareFund]: Prisma.Decimal.Value[] = [0, 0, 0], shopDays: ShopDays = [{ shopId: 'A', days: 31 }]): BookedSlip =>
  ({ employeeId, net: D(net), lines, company: { pf: D(pf), esi: D(esi), welfareFund: D(welfareFund ?? 0) }, shopDays });
