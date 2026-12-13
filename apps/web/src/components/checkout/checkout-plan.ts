import type { CataloguePlan } from '@/lib/plan-catalogue';

/** The plan named in the address: `?plan=pro` is Starter, `?plan=plus` is Growth. */
export function planFromParam(value: string | null): 'PRO' | 'PLUS' | null {
  return value === 'pro' ? 'PRO' : value === 'plus' ? 'PLUS' : null;
}

export const lowerPlan = (plan: 'PRO' | 'PLUS') => (plan === 'PRO' ? 'pro' : 'plus') as 'pro' | 'plus';

/** "3 users, 3 shops, 10,000 products", from the catalogue's limits. */
export function limitsLine(plan: CataloguePlan | undefined): string {
  if (!plan) return '';
  const { maxUsers, maxWarehouses, maxSkus } = plan.limits;
  const part = (count: number | null, one: string) => (count ? `${count.toLocaleString('en-IN')} ${one}${count === 1 ? '' : 's'}` : '');
  return [part(maxUsers, 'user'), part(maxWarehouses, 'shop'), part(maxSkus, 'product')].filter(Boolean).join(', ');
}
