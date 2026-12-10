/**
 * The name a customer sees for a plan. The ids stay PRO and PLUS in every payload; the name depends on the
 * workspace's pricing version (GET /billing/subscription → pricing.version): "legacy" is Pro and Plus, "2027" is
 * Starter and Growth. When the version is not known on the phone, the legacy names are used. When the app has
 * the subscription's `pricing.planName`, show that instead of calling this.
 */
export type PricingVersion = 'legacy' | '2027' | string | null | undefined;

export function planDisplayName(plan: string | null | undefined, version?: PricingVersion): string | null {
  const is2027 = version === '2027';
  switch (plan) {
    case 'PRO':
      return is2027 ? 'Starter' : 'Pro';
    case 'PLUS':
      return is2027 ? 'Growth' : 'Plus';
    case 'TRIAL':
      return 'Trial';
    default:
      return null;
  }
}
