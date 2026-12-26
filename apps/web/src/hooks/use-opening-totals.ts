import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { isOff } from './use-employee-job';
import { fetchTemplate, useCheckFile, useSaveFile, type CheckedFile } from './use-employee-import';

/** What people were paid in this tax year before the first month of the new payroll. Months are YYYY-MM, amounts are rupees as text. */
export type TotalsField = 'pay' | 'payWithoutBonus' | 'incomeTax' | 'ptFirstHalf' | 'ptSecondHalf' | 'lastYearPay';
export type OpeningAmounts = {
  pay: string;
  payWithoutBonus: string;
  incomeTax: string;
  /** Professional tax of April to September, and of October to March. "0": not taken yet; null: nobody has said. */
  ptFirstHalf: string | null;
  ptSecondHalf: string | null;
  /** Null: not known. */
  lastYearPay: string | null;
};
export type PersonTotals = {
  employee: { id: string; name: string; employeeCode: string };
  /** False without the right to change pay, and for the own record: the Owner enters that one. */
  mayChange: boolean;
  /** 0 while nothing is saved. */
  version: number;
  /** Null: none for this first month. */
  totals: OpeningAmounts | null;
};
export type OpeningTotals = {
  firstMonth: string;
  /** The last day that the totals are about. */
  until: string;
  /** What this first month asks for, by the names it has in the file. `about`: what to type. */
  columns: { field: TotalsField; name: string; about: string }[];
  missing: number;
  /** False: somebody without totals may not be named, so no page may say that all is done. */
  tellsAll: boolean;
  people: PersonTotals[];
};
/** `changed`: how many people have other totals now, or none. */
export type CheckedTotals = CheckedFile & { changed: number };
export type SavedTotals = { people: number; changed: number };

const PATH = '/payroll/opening-totals';
/** Under "payroll", so the lock of the HR pages takes it away too. */
const KEY = ['payroll', 'opening'] as const;
const RELOADED = ['payroll', 'hr-history'];

/** `firstMonth`: '' for the one of the company, or the one that Pay setup is about. Null while the server does not know the address. */
export function useOpeningTotals({ firstMonth, onlyMissing }: { firstMonth: string; onlyMissing: boolean }, enabled = true) {
  const query = useQuery({
    queryKey: [...KEY, firstMonth, onlyMissing],
    queryFn: async () => {
      try {
        return apiData(await api.get(PATH, { params: { ...(firstMonth && { firstMonth }), ...(onlyMissing && { show: 'missing' }) } })) as OpeningTotals;
      } catch (error: unknown) {
        if (isOff(error)) return null;
        throw error;
      }
    },
    enabled,
    staleTime: 2_000,
  });
  // A failed refresh keeps the page, with the window that is open on it.
  return { ...query, isError: query.isLoadingError };
}

/** Loads again also after a refusal: somebody else may have been faster, and the next window sends the new version. */
export function useSetTotals(employeeId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (totals: OpeningAmounts & { firstMonth: string; version: number }) => apiData(await api.put(`/payroll/employees/${employeeId}/opening-totals`, totals)) as PersonTotals,
    onSettled: () => Promise.all(RELOADED.map((root) => qc.invalidateQueries({ queryKey: [root] }))),
  });
}

/** The Excel file to fill in, with everybody the first month asks about. */
export const fetchTotalsTemplate = (firstMonth: string) => fetchTemplate(PATH, { firstMonth });
export const useCheckTotals = (firstMonth: string) => useCheckFile<CheckedTotals>(PATH, { firstMonth });
export const useSaveTotals = (firstMonth: string) => useSaveFile<SavedTotals>(PATH, RELOADED, { firstMonth });
