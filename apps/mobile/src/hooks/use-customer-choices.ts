import { useQuery } from '@tanstack/react-query';
import { fetchPage, type Customer } from '@/hooks/use-master-data';
import { toCustomerChoice } from '@/lib/customer-choice';
import { customerKeys } from '@/lib/query-keys';

/** The customers a form's picker offers, each with its shop; `shopId` keeps to one shop's. */
export function useCustomerChoices(search: string, shopId?: string) {
  const term = search.trim() || undefined;
  return useQuery<Customer[]>({
    queryKey: [...customerKeys.list({ search: term, shop_id: shopId }), 'choices'],
    queryFn: async () => (await fetchPage('/customers', { search: term, shop_id: shopId }, undefined, toCustomerChoice)).items,
  });
}
