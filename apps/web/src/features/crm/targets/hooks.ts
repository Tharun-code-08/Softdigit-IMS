import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { useCrmKey, useWrite } from '../hooks';

/** What one person is to reach in a month. Null is no target. */
export type Target = { wonValue: number | null; dealsWon: number | null; newLeads: number | null; calls: number | null; callsADay: number | null };
export type TargetPerson = { id: string; name: string; target: Target | null; before: Target | null };
export type Targets = { month: string; shopId: string; people: TargetPerson[] };
export type Against = { now: number; target: number | null };
export type Figures = { wonValue: Against; dealsWon: Against; newLeads: Against; calls: Against; callsToday: Against; forecast: number };
export type Performance = {
  month: string; running: boolean; deals: boolean; undated: number; total: Figures;
  people: ({ id: string; name: string; me: boolean } & Figures)[];
  teams: ({ id: string; name: string; people: number } & Figures)[];
};

/** Not read again behind somebody's back: what they type stands on what was read. */
export function useTargets(shopId: string, month: string) {
  const key = useCrmKey();
  return useQuery({ queryKey: key('targets', shopId, month), queryFn: async () => apiData<Targets>(await api.get('/crm/targets', { params: { shopId, month } })), enabled: shopId !== '', staleTime: Infinity });
}

export const useSetTargets = () => useWrite(async (targets: { shopId: string; month: string; people: ({ userId: string } & Target)[] }) => apiData<Targets>(await api.put('/crm/targets', targets)));

export function usePerformance(enabled = true) {
  const key = useCrmKey();
  return useQuery({ queryKey: key('performance'), queryFn: async () => apiData<Performance>(await api.get('/crm/performance')), enabled });
}

const two = (value: number) => String(value).padStart(2, '0');
/** `yyyy-mm`, some months from now. */
export function monthFromNow(by: number, now = new Date()): string {
  const first = new Date(now.getFullYear(), now.getMonth() + by, 1);
  return `${first.getFullYear()}-${two(first.getMonth() + 1)}`;
}
/** "January 2027" */
export const monthName = (month: string) => new Date(`${month}-15T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
