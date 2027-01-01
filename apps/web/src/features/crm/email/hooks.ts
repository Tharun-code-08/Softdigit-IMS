import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { useCrmKey, useWrite } from '../hooks';
import type { EmailTemplate, MailAbout } from '../types';

export function useEmailTemplates(enabled = true) {
  const key = useCrmKey();
  return useQuery({ queryKey: key('email-templates'), queryFn: async () => apiData<EmailTemplate[]>(await api.get('/crm/email-templates')), enabled, staleTime: 30_000 });
}

/** A template with its blanks filled in for this lead or person. */
export const readFilled = async (id: string, about: MailAbout) => apiData<{ subject: string; text: string }>(await api.get(`/crm/email-templates/${id}/filled`, { params: about }));

export type MailSent = { chatId: string; status: string; error: string | null };
export const useStartMail = () => useWrite(async (mail: MailAbout & { subject: string; text: string; key: string }) => apiData<MailSent>(await api.post('/crm/emails', mail)));
export const useSaveEmailTemplate = () => useWrite(async ({ id, ...text }: Omit<EmailTemplate, 'id'> & { id?: string }) => apiData<EmailTemplate>(await (id ? api.patch(`/crm/email-templates/${id}`, text) : api.post('/crm/email-templates', text))));
export const useRemoveEmailTemplate = () => useWrite(async (id: string) => apiData<{ id: string }>(await api.delete(`/crm/email-templates/${id}`)));
