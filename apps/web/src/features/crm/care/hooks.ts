import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { useCrmKey } from '../hooks';
import type { Named, Priority } from '../types';

export type CareKind = 'WARRANTY' | 'RENEWAL' | 'SERVICE' | 'REPEAT' | 'FEEDBACK' | 'BIRTHDAY' | 'SOLVED';
export type CareCustomer = { id: string; name: string; phone: string | null };
export type CareRule = { id: string; name: string; shopId: string; kind: CareKind; category: string; days: number; active: boolean; stopReason: string | null; template: { id: string; title: string } | null };
export type CareRuleInput = { id?: string; name: string; shopId: string; kind: CareKind; category: string; days: number; templateId: string | null; active: boolean };
export type CareItem = { id: string; kind: CareKind; state: 'SENDING' | 'SENT' | 'TASK' | 'DONE' | 'SKIPPED'; about: string; aboutDate: string | null; note: string | null; doneAt: string | null; customer: CareCustomer; message: { sentAt: string | null; deliveredAt: string | null; readAt: string | null; answeredAt: string | null } | null };
export type ComplaintState = 'OPEN' | 'WORKING' | 'SOLVED';
export type Complaint = { id: string; shopId: string; customer: CareCustomer; text: string; state: ComplaintState; rating: number | null; solution: string | null; createdAt: string; solvedAt: string | null; owner: Named | null;
  /** With the service desk on. `chatId`: the chat it was made from, when this person may read it. */
  number: number | null; kind: TicketKind; priority: Priority; dueAt: string | null; late: boolean; customerNote: string | null; chatId: string | null;
};
export type TicketKind = 'COMPLAINT' | 'QUESTION' | 'REPAIR' | 'RETURN' | 'DELIVERY' | 'OTHER';
export type NewTicket = { customerId?: string; chatId?: string; text: string; kind?: TicketKind; priority?: Priority };
export type Feedback = { asked: number; answered: number; average: number | null; answers: { id: string; customer: CareCustomer; about: string; rating: number; words: string | null; answeredAt: string }[] };
/** `leads`: the latest ones this customer sent. */
export type Referrer = { customer: CareCustomer; sent: number; became: number; leads: { id: string; name: string }[] };

const get = async <T,>(url: string, params?: object) => apiData<T>(await api.get(url, params ? { params } : undefined));

function useRead<T>(url: string, params?: object, enabled = true) {
  const key = useCrmKey();
  return useQuery({ queryKey: key('care', url, JSON.stringify(params ?? {})), queryFn: () => get<T>(url, params), enabled });
}
function useWrite<I, O>(send: (input: I) => Promise<O>) {
  const client = useQueryClient();
  const key = useCrmKey();
  return useMutation({ mutationFn: send, onSuccess: () => client.invalidateQueries({ queryKey: key('care') }) });
}

export const useItems = (view: 'todo' | 'all') => useRead<CareItem[]>('/crm/care/items', { view });
export const useItemDone = () => useWrite(async ({ id, note }: { id: string; note: string }) => apiData(await api.post(`/crm/care/items/${id}/done`, note ? { note } : {})));
export const useRules = () => useRead<CareRule[]>('/crm/care/rules');
export const useSaveRule = () => useWrite(async ({ id, ...body }: CareRuleInput) => apiData<CareRule>(await (id ? api.put(`/crm/care/rules/${id}`, body) : api.post('/crm/care/rules', body))));
export const useRemoveRule = () => useWrite(async (id: string) => apiData(await api.delete(`/crm/care/rules/${id}`)));
export const useFeedback = () => useRead<Feedback>('/crm/care/feedback');
export const useReferrals = () => useRead<Referrer[]>('/crm/referrals');
export const useCareCustomers = (q: string, shopId: string) => useRead<CareCustomer[]>('/crm/care/customers', { q, shopId }, q.length >= 2 && shopId !== '');
export const useCarePeople = (shopId: string) => useRead<Named[]>('/crm/care/people', { shopId });
export const useComplaints = () => useRead<Complaint[]>('/crm/complaints');
export const useTicketsOfChat = (chatId: string, enabled: boolean) => useRead<Complaint[]>('/crm/complaints', { chatId }, enabled);
export const useAddComplaint = () => useWrite(async (body: NewTicket) => apiData<Complaint>(await api.post('/crm/complaints', body)));
export const useChangeComplaint = () => useWrite(async ({ id, ...body }: { id: string; state?: ComplaintState; ownerId?: string | null; solution?: string; kind?: TicketKind; priority?: Priority }) => apiData<Complaint>(await api.patch(`/crm/complaints/${id}`, body)));
export const useReferral = (leadId: string) => useRead<{ customer: CareCustomer | null }>(`/crm/leads/${leadId}/referral`);
export const useSetReferral = (leadId: string) => useWrite(async (customerId: string | null) => apiData(await api.put(`/crm/leads/${leadId}/referral`, { customerId })));
