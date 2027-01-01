import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { useCrmKey, useWrite } from '../hooks';
import type { GivenAway, Named } from '../types';

export type Place = { latitude: number; longitude: number; accuracy: number };
export type Visit = {
  id: string; onDay: string; position: number; purpose: string; checkedInAt: string | null; checkedOutAt: string | null; outcome: string | null; who: Named; shop: Named;
  /** `id` is null for a record this person may not open. */
  about: { kind: 'lead' | 'person' | 'customer'; id: string | null; name: string; phone: string | null; address: string | null } | null;
  mine: boolean; mayPlan: boolean;
  /** Null for who may not see where somebody was. */
  places: { in: Place | null; out: Place | null } | null;
};
export type VisitAt = { leadId: string } | { contactId: string } | { customerId: string };

export function useVisits(params: { of?: 'mine' | 'all'; from?: string; to?: string; contactId?: string; leadId?: string }) {
  const key = useCrmKey();
  return useQuery({ queryKey: key('visits', params), queryFn: async () => apiData<Visit[]>(await api.get('/crm/visits', { params })) });
}
export const useAddVisit = () => useWrite(async (visit: { onDay: string; purpose: string; userId?: string } & VisitAt) => apiData<Visit>(await api.post('/crm/visits', visit)));
export const useChangeVisit = () => useWrite(async ({ id, ...changes }: { id: string; onDay?: string; purpose?: string; userId?: string }) => apiData<Visit | GivenAway>(await api.patch(`/crm/visits/${id}`, changes)));
export const useOrderVisits = () => useWrite(async (ids: string[]) => apiData<{ ids: string[] }>(await api.post('/crm/visits/order', { ids })));
export const useRemoveVisit = () => useWrite(async (id: string) => apiData<{ id: string }>(await api.delete(`/crm/visits/${id}`)));
export const useCheckIn = () => useWrite(async ({ id, place }: { id: string; place: Place | null }) => apiData<Visit>(await api.post(`/crm/visits/${id}/check-in`, place ? { place } : {})));
export const useCheckOut = () => useWrite(async ({ id, place, ...rest }: { id: string; place: Place | null; met: boolean; outcome?: string; task?: { title: string; dueAt: string } }) => apiData<Visit>(await api.post(`/crm/visits/${id}/check-out`, { ...rest, ...(place ? { place } : {}) })));

/** Where this device is, asked for once. Null when it cannot tell or may not: a visit counts without it. */
export const placeNow = (): Promise<Place | null> =>
  new Promise((done) => {
    if (!navigator.geolocation) return done(null);
    navigator.geolocation.getCurrentPosition(({ coords }) => done({ latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy }), () => done(null), { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 });
  });
