import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { useCrmKey, useWrite } from '../hooks';
import type { GivenAway, Named } from '../types';

export type MeetingState = 'PLANNED' | 'HELD' | 'NO_SHOW' | 'CANCELLED';
export type Invite = 'NONE' | 'WAITING' | 'SENDING' | 'SENT' | 'NOT_ALLOWED' | 'FAILED';
/** `id` is null for somebody this person may not open. */
export type MeetingPerson = { id: string | null; name: string; phone: string | null; invite: Invite; inviteNote: string | null; invitedAt: string | null };
export type Meeting = {
  id: string; title: string; startsAt: string; endsAt: string; place: string | null; link: string | null; note: string | null; state: MeetingState; outcome: string | null;
  host: Named | null; shop: Named; about: { kind: 'lead' | 'deal' | 'person'; id: string; name: string } | null; booked: boolean; colleagues: Named[]; people: MeetingPerson[];
};
/** The one record a meeting hangs on. */
export type MeetingOf = { leadId: string } | { dealId: string } | { contactId: string };
/** `refusal`: why this person gets no invitation by email. */
export type MeetingChoice = { id: string; name: string; email: string | null; main: boolean; refusal: string | null };
export type MeetingInput = { title?: string; startsAt?: string; minutes?: number; place?: string | null; link?: string | null; note?: string | null; hostId?: string; colleagueIds?: string[]; contactIds?: string[]; invite?: boolean };
export type Saved = Meeting & { clash: boolean };

export type BookingPage = { id: string; title: string; intro: string; minutes: number; gapMinutes: number; noticeHours: number; daysAhead: number; place: string | null; link: string | null; active: boolean; shop: Named; hosts: Named[]; path: string; booked: number };
export type BookingPages = { base: string | null; protection: boolean; pages: BookingPage[] };
export type BookingInput = Pick<BookingPage, 'title' | 'intro' | 'minutes' | 'gapMinutes' | 'noticeHours' | 'daysAhead' | 'place' | 'link' | 'active'> & { shopId: string; hostIds: string[] };

const get = async <T,>(url: string, params?: object) => apiData<T>(await api.get(url, params ? { params } : undefined));

export function useMeetings(of: MeetingOf) {
  const key = useCrmKey();
  return useQuery({ queryKey: key('meetings', of), queryFn: () => get<Meeting[]>('/crm/meetings', of) });
}
export function useMeetingChoices(of: MeetingOf | null) {
  const key = useCrmKey();
  return useQuery({ queryKey: key('meeting-people', of), queryFn: () => get<MeetingChoice[]>('/crm/meetings/people', of!), enabled: of !== null });
}
export const useAddMeeting = () => useWrite(async (meeting: MeetingInput & (MeetingOf | { shopId: string })) => apiData<Saved>(await api.post('/crm/meetings', meeting)));
export const useChangeMeeting = () => useWrite(async ({ id, ...changes }: MeetingInput & { id: string }) => apiData<Saved | GivenAway>(await api.patch(`/crm/meetings/${id}`, changes)));
export const useFinishMeeting = () => useWrite(async ({ id, ...end }: { id: string; state: MeetingState; outcome?: string }) => apiData<Meeting>(await api.post(`/crm/meetings/${id}/finish`, end)));

export function useBookingPages(enabled = true) {
  const key = useCrmKey();
  return useQuery({ queryKey: key('booking-pages'), queryFn: () => get<BookingPages>('/crm/booking-pages'), enabled });
}
export const useSaveBookingPage = () => useWrite(async ({ id, ...page }: BookingInput & { id?: string }) => apiData<{ id: string }>(await (id ? api.put(`/crm/booking-pages/${id}`, page) : api.post('/crm/booking-pages', page))));
export const useRemoveBookingPage = () => useWrite(async (id: string) => apiData<{ id: string }>(await api.delete(`/crm/booking-pages/${id}`)));

export function useCalendarFeed() {
  const key = useCrmKey();
  return useQuery({ queryKey: key('calendar-feed'), queryFn: () => get<{ since: string | null }>('/crm/calendar-feed') });
}
/** The address is in this answer only, and never kept with the other data of the page. */
export function useMakeFeed() {
  const client = useQueryClient();
  const key = useCrmKey();
  return useMutation({ mutationFn: async () => apiData<{ base: string | null; path: string }>(await api.post('/crm/calendar-feed')), onSuccess: () => client.invalidateQueries({ queryKey: key('calendar-feed') }) });
}
export const useRemoveFeed = () => useWrite(async () => apiData<{ since: null }>(await api.delete('/crm/calendar-feed')));
