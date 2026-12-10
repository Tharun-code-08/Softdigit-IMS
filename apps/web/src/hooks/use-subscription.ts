import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { subscriptionPricingVersion, type SubscriptionSnapshot } from '@/lib/plans';
import { apiData } from '@/lib/api-data';
import { usePricingStore } from '@/store/pricingStore';
import { useAuthStore } from '@/store/authStore';

export function useSubscription(enabled = true) {
  const query = useQuery({
    queryKey: ['billing', 'subscription'],
    enabled,
    queryFn: async () => {
      const res = await api.get('/billing/subscription');
      return apiData(res) as SubscriptionSnapshot;
    },
    staleTime: 5 * 60 * 1000,
  });
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const data = query.data;
  // Tell the small screens that name plans which plans this workspace is on.
  useEffect(() => {
    if (data && userId) usePricingStore.getState().set(userId, subscriptionPricingVersion(data));
  }, [data, userId]);
  return query;
}
