import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { customerList, customerOne } from '@/contracts/party';
import type { Customer } from '@/hooks/use-customers';
import { answerOf } from '@/lib/answer-check';
import { toCustomerChoice } from '@/lib/customer-choice';
import { fetchPage } from '@/lib/fetch-page';
import { customerKeys } from '@/lib/query-keys';

/** One customer as they are now, with their shop. */
export const readCustomerChoice = async (id: string): Promise<Customer> => toCustomerChoice(answerOf(customerOne, (await api.get(`/customers/${id}`)).data));

/** The customers a form's picker offers, each with its shop; `shopId` keeps to one shop's. */
export function useCustomerChoices(search: string, shopId?: string) {
  const term = search.trim() || undefined;
  return useQuery<Customer[]>({
    queryKey: [...customerKeys.list({ search: term, shop_id: shopId }), 'choices'],
    queryFn: async () => (await fetchPage('/customers', { search: term, shop_id: shopId }, undefined, toCustomerChoice, customerList)).items,
  });
}
