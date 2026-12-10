import { create } from 'zustand';
import type { PricingVersion } from '@/lib/plans';
import { useAuthStore } from '@/store/authStore';

/**
 * Which plans the signed-in workspace is on, as its subscription last said (billing/subscription `pricing.version`).
 * useSubscription writes it, so a small card that has no subscription of its own to hand can still name the plans
 * right. It belongs to one user: another user, or nobody signed in, reads as legacy (today's names).
 */
type PricingState = {
  userId: string | null;
  version: PricingVersion;
  set: (userId: string | null, version: PricingVersion) => void;
};

export const usePricingStore = create<PricingState>((set) => ({
  userId: null,
  version: 'legacy',
  set: (userId, version) => set({ userId, version }),
}));

/** The pricing version of the signed-in workspace; legacy until its subscription has loaded. */
export function useWorkspacePricingVersion(): PricingVersion {
  const currentUserId = useAuthStore((s) => s.user?.id ?? null);
  return usePricingStore((s) => (currentUserId && s.userId === currentUserId ? s.version : 'legacy'));
}
