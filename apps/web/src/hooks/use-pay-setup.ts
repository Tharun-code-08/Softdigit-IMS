import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { getApiErrorCode } from '@/lib/api-error';
import { isOff } from './use-employee-job';

/** What a company enters before the new payroll can start. Months are YYYY-MM and days YYYY-MM-DD, in the company's time zone. */

/** Something that is still open. The server writes `text`; `link` is the page where it is put right, null for Pay setup itself. */
export type OpenPoint = { code: string; text: string; link: string | null };

type PaySetupValues = {
  /** For people without a shop. */
  defaultShopId: string | null;
  /** Null: nobody has said it yet. The code and the first day come with a registration. */
  pfRegistered: boolean | null;
  pfCode: string | null;
  pfSince: string | null;
  esiRegistered: boolean | null;
  esiCode: string | null;
  esiSince: string | null;
};
export type PaySetup = PaySetupValues & {
  /** One for the whole page, its places and shops included. It goes up with every change. */
  version: number;
  /** From this month on the new payroll makes the runs; null: it has not been started. */
  firstMonth: string | null;
  /** The month that `missing` is about. */
  month: string;
  /** After the start and for the Owner alone: how many people get their old deductions back when the start is taken back. */
  endedPeople: number | null;
  missing: OpenPoint[];
  /** False: `missing` does not name everybody whose PF or ESI is not decided, so no page may say that all is done. An older server leaves it out. */
  tellsCovers?: boolean;
  /** For a company that soon has to register for PF or ESI. */
  warnings: string[];
};

export type PlaceKind = 'TOWN' | 'CHENNAI' | 'VILLAGE';
/** A town or a village that takes professional tax. */
export type LocalBody = {
  id: string;
  name: string;
  kind: PlaceKind;
  /** The amounts of the law, one for each band; null: they are not certain for this place. */
  startAmounts: number[] | null;
  /** The months whose pay the tax is taken from. */
  cutMonths: number[];
  /** From which half-year on, newest first. */
  confirmed: { from: string; amounts: number[]; document: string; documentDate: string; by: string; at: string }[];
};
/** `isActive`: false for one that is switched off and still needed here. */
export type ShopWithPlace = { id: string; name: string; people: number; isActive: boolean; state: string | null; localBodyId: string | null };
export type LocalBodies = {
  version: number;
  /** The average income of a half-year up to which each band goes. Above the last one there is one band more. */
  upTo: number[];
  /** The first days of the half-years that can be confirmed, newest first. */
  halfYears: string[];
  places: LocalBody[];
  shops: ShopWithPlace[];
};

/** Under "payroll", so the lock of the HR pages takes it away too. */
const KEY = ['payroll'] as const;
/** What is missing also depends on people and shops, so each page asks again. The parts of one page ask together. */
const staleTime = 2_000;

/**
 * Null while SoftDigit has not switched the new payroll on for the company, or the server does not know it. `month`: what is
 * missing for that one. Needs `payroll:read`.
 */
export function usePaySetup(month = '', enabled = true) {
  const query = useQuery({
    queryKey: [...KEY, 'setup', month],
    queryFn: async () => {
      try {
        return apiData(await api.get('/payroll/setup', { params: month ? { month } : undefined })) as PaySetup;
      } catch (error: unknown) {
        if (getApiErrorCode(error) === 'PAYROLL_OFF' || isOff(error)) return null;
        throw error;
      }
    },
    enabled,
    staleTime,
  });
  // A failed refresh keeps the page, with the window that is open on it.
  return { ...query, isError: query.isLoadingError };
}

export function useLocalBodies() {
  const query = useQuery({ queryKey: [...KEY, 'local-bodies'], queryFn: async () => apiData(await api.get('/payroll/local-bodies')) as LocalBodies, staleTime });
  return { ...query, isError: query.isLoadingError };
}

/**
 * Loads everything again, also after a refusal: somebody else may have been faster. The window waits for it, because every
 * change raises the version that the next window sends.
 */
function usePaySetupMutation<Input>(mutationFn: (input: Input) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn,
    onSettled: () => Promise.all([KEY, ['hr-settings'], ['hr-history']].map((queryKey) => qc.invalidateQueries({ queryKey }))),
  });
}

type WithVersion<T> = T & { version: number };

export const useSavePaySetup = () => usePaySetupMutation((values: WithVersion<PaySetupValues>) => api.patch('/payroll/setup', values));

export const useStartPayroll = () =>
  usePaySetupMutation((start: WithVersion<{ firstMonth: string; endOldDeductions: boolean; deleteDrafts: boolean }>) => api.post('/payroll/start', start));

export const useTakeBackStart = () => usePaySetupMutation((params: WithVersion<{ bringBack: boolean }>) => api.delete('/payroll/start', { params }));

export const useAddPlace = () => usePaySetupMutation((place: WithVersion<{ name: string; kind: PlaceKind }>) => api.post('/payroll/local-bodies', place));

export const useConfirmPlace = () =>
  usePaySetupMutation(({ id, ...amounts }: WithVersion<{ id: string; from: string; amounts: number[]; document: string; documentDate: string }>) =>
    api.post(`/payroll/local-bodies/${id}/confirm`, amounts));

export const useRemovePlace = () => usePaySetupMutation(({ id, version }: WithVersion<{ id: string }>) => api.delete(`/payroll/local-bodies/${id}`, { params: { version } }));

export const useSetShopPlace = () =>
  usePaySetupMutation(({ shopId, ...place }: WithVersion<{ shopId: string; state: string; localBodyId: string | null }>) => api.put(`/payroll/shops/${shopId}/place`, place));
