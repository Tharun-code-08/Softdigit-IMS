import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { addIn, draftRow, patchIn, removeIn, useOptimisticMutation, type OptimisticPatch } from '@/lib/optimistic';

/** B2.3: a customer's or supplier's other addresses and contacts. */

export type PartyBookKind = 'customer' | 'supplier';
const base = (kind: PartyBookKind) => (kind === 'customer' ? '/customers' : '/suppliers');

export type PartyAddress = {
  id: string;
  label: string;
  isBilling: boolean;
  isShipping: boolean;
  isDefaultShipping: boolean;
  line1: string;
  line2: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  country: string | null;
  gstin: string | null;
  phone: string | null;
  isActive: boolean;
};
export type PartyAddressInput = Partial<Omit<PartyAddress, 'id'>>;
export type MainAddress = { line1: string | null; city: string | null; state: string | null; postalCode: string | null; country: string | null; gstin: string | null; phone: string | null };
export type PartyContact = { id: string; name: string; designation: string | null; email: string | null; phone: string | null; isPrimary: boolean; isActive: boolean };
export type PartyContactInput = Partial<Omit<PartyContact, 'id'>>;

const keys = {
  addresses: (kind: PartyBookKind, id: string) => ['party-book', kind, id, 'addresses'] as const,
  contacts: (kind: PartyBookKind, id: string) => ['party-book', kind, id, 'contacts'] as const,
};

export function usePartyAddresses(kind: PartyBookKind, partyId: string) {
  return useQuery({
    queryKey: keys.addresses(kind, partyId),
    queryFn: async () => apiData<{ main: MainAddress | null; addresses: PartyAddress[] }>(await api.get(`${base(kind)}/${partyId}/addresses`)),
    enabled: Boolean(partyId),
  });
}

export function usePartyContacts(kind: PartyBookKind, partyId: string) {
  return useQuery({
    queryKey: keys.contacts(kind, partyId),
    queryFn: async () => apiData<PartyContact[]>(await api.get(`${base(kind)}/${partyId}/contacts`)),
    enabled: Boolean(partyId),
  });
}

function useBookMutation<I>(kind: PartyBookKind, partyId: string, fn: (input: I) => Promise<unknown>, optimistic?: (input: I) => OptimisticPatch[]) {
  const qc = useQueryClient();
  return useOptimisticMutation({ mutationFn: fn, optimistic, onSuccess: () => qc.invalidateQueries({ queryKey: ['party-book', kind, partyId] }) });
}

export const useSaveAddress = (kind: PartyBookKind, partyId: string) =>
  useBookMutation(kind, partyId, async ({ id, ...input }: { id?: string } & PartyAddressInput) =>
    apiData<PartyAddress>(id ? await api.patch(`${base(kind)}/addresses/${id}`, input) : await api.post(`${base(kind)}/${partyId}/addresses`, input)), ({ id, ...input }) => (id ? patchIn(keys.addresses(kind, partyId), id, { ...input, isDefaultShipping: undefined }) : []),
  );
export const useDeleteAddress = (kind: PartyBookKind, partyId: string) => useBookMutation(kind, partyId, async ({ id }: { id: string }) => api.delete(`${base(kind)}/addresses/${id}`), ({ id }) => removeIn(keys.addresses(kind, partyId), id));
export const useSaveContact = (kind: PartyBookKind, partyId: string) =>
  useBookMutation(kind, partyId, async ({ id, ...input }: { id?: string } & PartyContactInput) =>
    apiData<PartyContact>(id ? await api.patch(`${base(kind)}/contacts/${id}`, input) : await api.post(`${base(kind)}/${partyId}/contacts`, input)), ({ id, ...input }) =>
      id
        ? patchIn(keys.contacts(kind, partyId), id, { ...input, isPrimary: undefined })
        : addIn(keys.contacts(kind, partyId), draftRow({ designation: null, email: null, phone: null, isActive: true, ...input, isPrimary: false })),
  );
export const useDeleteContact = (kind: PartyBookKind, partyId: string) => useBookMutation(kind, partyId, async ({ id }: { id: string }) => api.delete(`${base(kind)}/contacts/${id}`), ({ id }) => removeIn(keys.contacts(kind, partyId), id));
