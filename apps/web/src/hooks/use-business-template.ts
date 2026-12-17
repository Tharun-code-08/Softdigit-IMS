import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { useAuthStore } from '@/store/authStore';

/** Company setting: the business template the company runs on (set when a template is published). */
export const BUSINESS_TEMPLATE_KEY = 'business.template';
export const GUEST_HOUSE_TEMPLATE = 'guest-house';

/** The company's business template key, or null (none, not readable, or still loading). */
export function useBusinessTemplate(): { template: string | null; isLoading: boolean } {
  const tenant = useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
  const { data, isLoading } = useQuery({
    queryKey: ['company-settings', tenant, BUSINESS_TEMPLATE_KEY],
    queryFn: async () => {
      try {
        const row = apiData<{ value: string }>(await api.get(`/company-settings/${BUSINESS_TEMPLATE_KEY}`));
        return row?.value?.trim() || null;
      } catch {
        // Not set (or not readable by this role): no template, the standard screens.
        return null;
      }
    },
    staleTime: 5 * 60_000,
  });
  return { template: data ?? null, isLoading };
}

/** Whether the company runs on the Guest house template (canteen menu at the till, parcel timings, blank-friendly import). */
export function useIsGuestHouse(): boolean {
  return useBusinessTemplate().template === GUEST_HOUSE_TEMPLATE;
}
