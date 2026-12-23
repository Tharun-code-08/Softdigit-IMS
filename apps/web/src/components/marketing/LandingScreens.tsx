import type { ReactNode } from 'react';
import { AlertTriangle } from '@/components/ui/icons';
import { cn } from '@/lib/cn';

/**
 * Small, realistic product screens for the landing page, drawn in HTML so they stay
 * sharp at any size and read as the real app (real labels, amounts and items) rather
 * than grey placeholder bars. The figures are made up for illustration.
 */

export function WindowFrame({ children, className, dark = false }: { children: ReactNode; className?: string; dark?: boolean }) {
  return (
    <div
      className={cn(
        'overflow-hidden rounded-2xl ring-1',
        dark ? 'bg-slate-900 ring-white/10' : 'bg-white ring-black/5',
        'shadow-[0_50px_100px_-40px_rgba(15,23,42,0.45),0_20px_40px_-30px_rgba(15,23,42,0.3)]',
        className,
      )}
    >
      <div className={cn('flex h-9 items-center gap-1.5 border-b px-4', dark ? 'border-white/10' : 'border-slate-100')}>
        <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" />
        <span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" />
        <span className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
        <span className={cn('mx-auto rounded-md px-10 py-0.5 text-[10px]', dark ? 'bg-white/5 text-slate-500' : 'bg-slate-100 text-slate-400')}>
          app.softdigitconsulting.com
        </span>
      </div>
      {children}
    </div>
  );
}

const NAV = ['Home', 'Products', 'Stock', 'Buying', 'Selling', 'Reports'];

const KPIS = [
  { label: "Today's sales", value: '₹48,250', change: '+12%', up: true },
  { label: 'Purchases', value: '₹12,600', change: '+4%', up: true },
  { label: 'Stock value', value: '₹18.4L', change: '-2%', up: false },
  { label: 'Low stock', value: '4 items', change: 'Reorder', up: null },
];

const BILLS = [
  { no: 'INV-1042', who: 'Sri Lakshmi Stores', amount: '₹4,385', status: 'Paid' },
  { no: 'INV-1041', who: 'Walk-in customer', amount: '₹1,179', status: 'Paid' },
  { no: 'INV-1040', who: 'Green Mart', amount: '₹14,900', status: 'Due' },
];

/** Sales over the last 14 days, as points on a 0–100 scale. */
const SALES = [38, 44, 41, 52, 49, 58, 55, 63, 60, 68, 66, 74, 71, 82];

function areaPath(values: number[], width: number, height: number) {
  const step = width / (values.length - 1);
  const pts = values.map((v, i) => [i * step, height - (v / 100) * height] as const);
  const line = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  return { line, area: `${line} L${width},${height} L0,${height} Z` };
}

export function DashboardScreen() {
  const { line, area } = areaPath(SALES, 600, 140);
  return (
    <div className="flex bg-[#f7f8fa] text-left">
      <aside className="hidden w-44 shrink-0 flex-col gap-1 bg-white p-4 md:flex">
        <div className="mb-4 flex items-center gap-2">
          <span className="h-6 w-6 rounded-lg bg-(--lp-accent)" />
          <span className="text-xs font-semibold text-slate-900">SoftdigitIMS</span>
        </div>
        {NAV.map((item, i) => (
          <span
            key={item}
            className={cn('rounded-lg px-3 py-1.5 text-xs', i === 0 ? 'bg-slate-100 font-semibold text-slate-900' : 'text-slate-500')}
          >
            {item}
          </span>
        ))}
      </aside>
      <div className="min-w-0 flex-1 space-y-4 p-4 sm:p-6">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-[11px] text-slate-400">Good morning</p>
            <p className="text-base font-semibold text-slate-900">Today at your store</p>
          </div>
          <span className="rounded-full bg-(--lp-accent) px-3 py-1 text-[11px] font-semibold text-(--lp-on-accent)">+ New bill</span>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {KPIS.map((k) => (
            <div key={k.label} className="rounded-xl bg-white p-3 ring-1 ring-black/5">
              <p className="text-[11px] text-slate-500">{k.label}</p>
              <p className="mt-1 text-lg font-semibold tracking-tight text-slate-900">{k.value}</p>
              <p
                className={cn(
                  'mt-0.5 text-[10px] font-medium',
                  k.up === true && 'text-emerald-600',
                  k.up === false && 'text-rose-500',
                  k.up === null && 'text-amber-600',
                )}
              >
                {k.change}
              </p>
            </div>
          ))}
        </div>
        <div className="grid gap-3 lg:grid-cols-[1.6fr_1fr]">
          <div className="rounded-xl bg-white p-4 ring-1 ring-black/5">
            <div className="flex items-baseline justify-between">
              <p className="text-xs font-semibold text-slate-900">Sales, last 14 days</p>
              <p className="text-[11px] text-emerald-600">+21%</p>
            </div>
            <svg viewBox="0 0 600 140" className="mt-3 h-28 w-full text-(--lp-accent)" preserveAspectRatio="none" aria-hidden>
              <defs>
                <linearGradient id="landingSales" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="currentColor" stopOpacity="0.25" />
                  <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
                </linearGradient>
              </defs>
              <path d={area} fill="url(#landingSales)" />
              <path d={line} fill="none" stroke="currentColor" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
            </svg>
          </div>
          <div className="rounded-xl bg-white p-4 ring-1 ring-black/5">
            <p className="text-xs font-semibold text-slate-900">Recent bills</p>
            <ul className="mt-2 divide-y divide-slate-100">
              {BILLS.map((b) => (
                <li key={b.no} className="flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-[11px] font-medium text-slate-800">{b.who}</p>
                    <p className="text-[10px] text-slate-400">{b.no}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-[11px] font-semibold text-slate-900">{b.amount}</p>
                    <p className={cn('text-[10px]', b.status === 'Paid' ? 'text-emerald-600' : 'text-amber-600')}>{b.status}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}

const STOCK = [
  { item: 'Basmati rice 5 kg', code: 'RICE-5', main: 42, branch: 18, low: false },
  { item: 'Sunflower oil 1 L', code: 'OIL-1', main: 6, branch: 2, low: true },
  { item: 'LED bulb 9W', code: 'LED-9', main: 120, branch: 64, low: false },
  { item: 'Bath soap 100 g', code: 'SOAP-100', main: 85, branch: 40, low: false },
  { item: 'Tea powder 250 g', code: 'TEA-250', main: 3, branch: 0, low: true },
];

/** The stock list across two stores. */
export function StockScreen() {
  return (
    <div className="p-4 text-left sm:p-6">
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold text-slate-900">Stock</p>
        <span className="rounded-full bg-slate-100 px-3 py-1 text-[11px] text-slate-600">All stores</span>
      </div>
      <table data-mobile="off" className="mt-4 w-full text-[12px]">
        <thead>
          <tr className="border-b border-slate-200 text-left text-[11px] text-slate-500">
            <th className="pb-2 font-medium">Item</th>
            <th className="pb-2 text-right font-medium">Main store</th>
            <th className="hidden pb-2 text-right font-medium sm:table-cell">Branch</th>
            <th className="pb-2 text-right font-medium">Status</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {STOCK.map((s) => (
            <tr key={s.code}>
              <td className="py-2.5">
                <p className="font-medium text-slate-900">{s.item}</p>
                <p className="text-[10px] text-slate-400">{s.code}</p>
              </td>
              <td className="py-2.5 text-right tabular-nums text-slate-700">{s.main}</td>
              <td className="hidden py-2.5 text-right tabular-nums text-slate-700 sm:table-cell">{s.branch}</td>
              <td className="py-2.5 text-right">
                <span
                  className={cn(
                    'rounded-full px-2 py-0.5 text-[10px] font-medium',
                    s.low ? 'bg-amber-50 text-amber-700' : 'bg-emerald-50 text-emerald-700',
                  )}
                >
                  {s.low ? 'Low' : 'In stock'}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const INVOICE_LINES = [
  { item: 'Basmati rice 5 kg', hsn: '1006', qty: 4, amount: '2,160.00' },
  { item: 'Sunflower oil 1 L', hsn: '1512', qty: 6, amount: '960.00' },
  { item: 'LED bulb 9W', hsn: '8539', qty: 10, amount: '990.00' },
];

export function InvoiceScreen() {
  return (
    <div className="rounded-xl bg-white p-5 text-left shadow-[0_30px_60px_-30px_rgba(15,23,42,0.35)] ring-1 ring-black/5">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Tax invoice</p>
          <p className="mt-1 text-sm font-semibold text-slate-900">INV-1042</p>
          <p className="text-[11px] text-slate-500">Sri Lakshmi Stores · GSTIN 33ABCDE1234F1Z5</p>
        </div>
        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700">Paid</span>
      </div>
      <table data-mobile="off" className="mt-4 w-full text-[11px]">
        <thead>
          <tr className="border-b border-slate-100 text-left text-slate-400">
            <th className="pb-1.5 font-medium">Item</th>
            <th className="pb-1.5 font-medium">HSN</th>
            <th className="pb-1.5 text-right font-medium">Qty</th>
            <th className="pb-1.5 text-right font-medium">Amount</th>
          </tr>
        </thead>
        <tbody>
          {INVOICE_LINES.map((l) => (
            <tr key={l.item} className="text-slate-700">
              <td className="py-1.5">{l.item}</td>
              <td className="py-1.5 text-slate-400">{l.hsn}</td>
              <td className="py-1.5 text-right tabular-nums">{l.qty}</td>
              <td className="py-1.5 text-right tabular-nums">₹{l.amount}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="mt-3 space-y-1 border-t border-slate-100 pt-3 text-[11px]">
        <div className="flex justify-between text-slate-500"><dt>Taxable value</dt><dd className="tabular-nums">₹4,110.00</dd></div>
        <div className="flex justify-between text-slate-500"><dt>CGST</dt><dd className="tabular-nums">₹137.40</dd></div>
        <div className="flex justify-between text-slate-500"><dt>SGST</dt><dd className="tabular-nums">₹137.40</dd></div>
        <div className="flex justify-between pt-1 text-sm font-semibold text-slate-900"><dt>Total</dt><dd className="tabular-nums">₹4,384.80</dd></div>
      </dl>
    </div>
  );
}

/** A phone ringing up a quick sale. */
export function PhoneScreen() {
  return (
    <div className="mx-auto w-[220px] rounded-[2.4rem] bg-slate-900 p-2.5 shadow-[0_40px_80px_-30px_rgba(15,23,42,0.6)]">
      <div className="overflow-hidden rounded-[1.9rem] bg-white text-left">
        <div className="flex justify-center pt-2">
          <span className="h-5 w-20 rounded-full bg-slate-900" />
        </div>
        <div className="px-4 pb-5 pt-3">
          <p className="text-[10px] text-slate-400">New sale</p>
          <p className="text-2xl font-semibold tracking-tight text-slate-900">₹1,179</p>
          <ul className="mt-3 space-y-2">
            {[
              ['Tea powder 250 g', '2 × ₹180'],
              ['Bath soap 100 g', '5 × ₹45'],
              ['LED bulb 9W', '6 × ₹99'],
            ].map(([item, qty]) => (
              <li key={item} className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2">
                <span className="text-[11px] font-medium text-slate-800">{item}</span>
                <span className="text-[10px] text-slate-500">{qty}</span>
              </li>
            ))}
          </ul>
          <div className="mt-4 rounded-full bg-(--lp-accent) py-2 text-center text-[11px] font-semibold text-(--lp-on-accent)">Charge ₹1,179</div>
        </div>
      </div>
    </div>
  );
}

export function LowStockCard() {
  return (
    <div className="space-y-2.5 text-left">
      {[
        { item: 'Tea powder 250 g', left: '3 left', tone: 'bg-rose-500' },
        { item: 'Sunflower oil 1 L', left: '8 left', tone: 'bg-amber-500' },
      ].map((n) => (
        <div key={n.item} className="flex items-center gap-3 rounded-2xl bg-white/90 p-3 shadow-sm ring-1 ring-black/5 backdrop-blur">
          <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white', n.tone)} aria-hidden>
            <AlertTriangle className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[12px] font-semibold text-slate-900">{n.item}</p>
            <p className="text-[11px] text-slate-500">{n.left} · reorder from your supplier</p>
          </div>
          <span className="text-[11px] font-semibold text-slate-900 underline decoration-(--lp-accent) decoration-2 underline-offset-4">Order</span>
        </div>
      ))}
    </div>
  );
}

/** A small month-by-month bar chart. */
export function ReportBars() {
  const months = [
    ['Jul', 46],
    ['Aug', 58],
    ['Sep', 52],
    ['Oct', 70],
    ['Nov', 64],
    ['Dec', 88],
  ] as const;
  return (
    <div className="flex h-40 items-stretch justify-between gap-3" aria-hidden>
      {months.map(([m, v], i) => (
        <div key={m} className="flex h-full flex-1 flex-col items-center gap-2">
          <div className="flex w-full flex-1 items-end">
            <div
              className={cn('w-full rounded-t-lg', i === months.length - 1 ? 'bg-(--lp-accent)' : 'bg-slate-200 dark:bg-white/15')}
              style={{ height: `${v}%` }}
            />
          </div>
          <span className="text-[10px] text-slate-500">{m}</span>
        </div>
      ))}
    </div>
  );
}
