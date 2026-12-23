import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Cell, Pie, PieChart, ResponsiveContainer } from 'recharts';
import { ChevronRight } from '@/components/ui/icons';

export type CategoryCount = { category: string; count: number };

const COLORS = ['#153b70', '#2459a6', '#4c83d5', '#92b4dd', '#3e9677', '#d6a23a'];
const OTHER_COLOR = '#cbd5e1';
/** Categories listed by name; the rest are summed into one "Other" row. */
export const TOP_CATEGORIES = 6;

export type CategorySlice = { key: string; label: string; count: number; share: number; color: string; categories: string[] };

/** Largest categories first; anything past the top six becomes "Other (n categories)". */
export function categorySlices(rows: CategoryCount[], top = TOP_CATEGORIES): { slices: CategorySlice[]; total: number } {
  const sorted = rows.filter((row) => row.count > 0).sort((a, b) => b.count - a.count || a.category.localeCompare(b.category));
  const total = sorted.reduce((sum, row) => sum + row.count, 0);
  const share = (count: number) => (total ? Math.round((count / total) * 100) : 0);
  const head = sorted.length > top + 1 ? sorted.slice(0, top) : sorted;
  const rest = sorted.slice(head.length);
  const slices: CategorySlice[] = head.map((row, index) => ({
    key: row.category, label: row.category, count: row.count, share: share(row.count), color: COLORS[index % COLORS.length], categories: [row.category],
  }));
  if (rest.length) {
    const count = rest.reduce((sum, row) => sum + row.count, 0);
    slices.push({ key: '__other', label: `Other (${rest.length} categories)`, count, share: share(count), color: OTHER_COLOR, categories: rest.map((row) => row.category) });
  }
  return { slices, total };
}

/**
 * Dashboard card: the catalog by category as a small ring with the product count in the middle,
 * and a ranked list beside it. A named category opens Products filtered to it.
 */
export function CategoryMixCard({ rows, animate }: { rows: CategoryCount[]; animate: boolean }) {
  const navigate = useNavigate();
  const { slices, total } = useMemo(() => categorySlices(rows), [rows]);
  const categoryCount = rows.filter((row) => row.count > 0).length;

  // Side by side only when the card itself is wide; in a narrow dashboard column the list goes under the ring.
  return <div className="@container"><div className="flex flex-col items-center gap-4 @md:flex-row">
    <div className="relative h-[150px] w-[150px] shrink-0" aria-hidden="true">
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie data={slices} dataKey="count" nameKey="label" innerRadius={50} outerRadius={72} paddingAngle={slices.length > 1 ? 2 : 0}
            stroke="none" isAnimationActive={animate} animationDuration={600}>
            {slices.map((slice) => <Cell key={slice.key} fill={slice.color} />)}
          </Pie>
        </PieChart>
      </ResponsiveContainer>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="text-xl font-semibold leading-none text-foreground">{total.toLocaleString('en-IN')}</span>
        <span className="mt-1 text-[11px] text-muted-foreground">products</span>
      </div>
    </div>
    <div className="w-full min-w-0 flex-1">
      <p className="sr-only">{total} products in {categoryCount} categories.</p>
      <ul className="space-y-0.5" data-testid="category-mix-list">
        {slices.map((slice) => {
          const named = slice.categories.length === 1;
          const content = <>
            <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: slice.color }} aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate text-left text-foreground" title={slice.label}>{slice.label}</span>
            <span className="tabular-nums text-foreground">{slice.count.toLocaleString('en-IN')}</span>
            <span className="w-9 text-right tabular-nums text-muted-foreground">{slice.share}%</span>
          </>;
          return <li key={slice.key}>
            {named
              ? <button type="button" onClick={() => navigate(`/products?category=${encodeURIComponent(slice.label)}`)}
                className="group flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted max-md:min-h-10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
                aria-label={`${slice.label}: ${slice.count} products. Show them`}>
                {content}
                <ChevronRight size={14} className="text-muted-foreground opacity-0 group-hover:opacity-100" aria-hidden="true" />
              </button>
              : <div className="flex items-center gap-2 px-2 py-1.5 text-sm" title={slice.categories.join(', ')}>
                {content}
                <span className="w-[14px]" aria-hidden="true" />
              </div>}
          </li>;
        })}
      </ul>
    </div>
  </div></div>;
}
