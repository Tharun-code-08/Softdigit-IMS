import type { TillSaleAnswer } from '@/contracts/till';
import { formatMoney } from '@/lib/format';
import { clockOf } from '@/lib/kit/clock';
import { documentStatus } from '@/lib/kit/document-status';
import type { Status } from '@/lib/kit/status';
import { methodLabel } from '@/lib/pos/till';

/** The bills of a till on one day (GET /pos/sales). Pure rules, tested in till-sales.test.ts. */
export type TillSale = {
  id: string;
  number: string;
  createdAt: string;
  total: number;
  /** How much of it was given back, for goods that came back. */
  credited: number;
  status: string;
  buyer: string;
  /** The ways it was paid. */
  methods: string[];
  /** Null for a sale without a shift: only a shift says at which till it was made. */
  till: string | null;
};

export function toTillSale(raw: unknown): TillSale {
  const sale = raw as TillSaleAnswer;
  return {
    id: String(sale.id),
    number: String(sale.invoiceNumber ?? ''),
    createdAt: String(sale.createdAt ?? ''),
    total: Number(sale.totalValue ?? 0),
    credited: Number(sale.creditedValue ?? 0),
    status: String(sale.status ?? ''),
    buyer: String(sale.buyer ?? ''),
    methods: Array.isArray(sale.methods) ? sale.methods.map(String) : [],
    till: sale.till?.name ?? null,
  };
}

export type TillSalesAsked = { shopId: string; day: string; tillId?: string };
/** As the route names it. Empty ones are left out when it is sent. */
export const tillSalesQuery = ({ shopId, day, tillId }: TillSalesAsked) => ({ shopId, date: day, posProfileId: tillId });

/** "14:05 · ₹1,500.00 · Cash, UPI". `showsTill`: where the sales of several tills stand in one list. */
export function saleText({ createdAt, total, methods, till }: TillSale, { showsTill, money = formatMoney }: { showsTill: boolean; money?: (value: number) => string }): string {
  return [clockOf(createdAt).time, money(total), methods.map(methodLabel).join(', '), showsTill ? till : null].filter(Boolean).join(' · ');
}

/** What is not as usual: a sale at the till is paid at once, so "Paid" is left out. */
export function saleStatuses({ status, credited }: TillSale, money: (value: number) => string = formatMoney): Status[] {
  return [
    ...(status === 'PAID' ? [] : [documentStatus('invoice', status)]),
    ...(credited > 0 ? [{ label: `Credited ${money(credited)}`, tone: 'warning' as const }] : []),
  ];
}
