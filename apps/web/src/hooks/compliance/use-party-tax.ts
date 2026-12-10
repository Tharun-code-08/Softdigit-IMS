import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { accountingKeys } from '@/hooks/accounting/use-accounting-status';
import type { PartyGstinState } from '@/hooks/compliance/use-gst-portal';

/** Party tax identity (Compliance): each customer's and supplier's GSTIN, PAN and (suppliers) TDS section. */

export type PartyTaxRow = {
  partyType: 'CUSTOMER' | 'SUPPLIER';
  partyId: string;
  partyName: string;
  partyCode: string;
  taxId: string | null;
  pan: string | null;
  tdsSection: { id: string; code: string; name: string } | null;
  /** NONE: no GSTIN. Otherwise what the GST portal last said. */
  state: PartyGstinState | 'NONE';
  legalName: string | null;
};

export type PartyTaxList = {
  items: PartyTaxRow[];
  meta: { page: number; limit: number; total: number; totalPages: number };
  summary: { parties: number; missingGstin: number; problems: number };
};

export type PartyTaxKind = 'all' | 'customers' | 'suppliers';
export type PartyTaxFilter = 'all' | 'missing' | 'problems';
export type PartyTaxQuery = { party: PartyTaxKind; filter: PartyTaxFilter; search: string; page: number };
/** A field left out is left alone; null clears it. */
export type PartyTaxChange = { taxId?: string | null; pan?: string | null; tdsSectionId?: string | null };

export const partyTaxKeys = { all: ['compliance', 'party-tax'] as const };
export const PARTY_TAX_PAGE_SIZE = 25;

export function usePartyTax(query: PartyTaxQuery) {
  return useQuery({
    queryKey: [...partyTaxKeys.all, query.party, query.filter, query.search, query.page],
    queryFn: async () => {
      const params: Record<string, string | number> = { party: query.party, filter: query.filter, page: query.page, limit: PARTY_TAX_PAGE_SIZE };
      if (query.search.trim()) params.search = query.search.trim();
      return apiData<PartyTaxList>(await api.get('/accounting/tax/parties', { params }));
    },
    placeholderData: keepPreviousData,
  });
}

export function useUpdatePartyTax() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ row, change }: { row: Pick<PartyTaxRow, 'partyType' | 'partyId'>; change: PartyTaxChange }) =>
      apiData<PartyTaxRow>(await api.patch(`/accounting/tax/parties/${row.partyType === 'CUSTOMER' ? 'customers' : 'suppliers'}/${row.partyId}/tax-identity`, change)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: partyTaxKeys.all });
      // The "no GSTIN" count on the Compliance home.
      void queryClient.invalidateQueries({ queryKey: ['compliance', 'summary'] });
      void queryClient.invalidateQueries({ queryKey: [...accountingKeys.all, 'party-gstins'] });
      void queryClient.invalidateQueries({ queryKey: ['customers'] });
      void queryClient.invalidateQueries({ queryKey: ['suppliers'] });
    },
  });
}
