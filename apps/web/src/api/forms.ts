import { api } from './client';
import { apiData } from '@/lib/api-data';

export type FormField = { fieldKey: string; width: number; required: boolean; readOnly: boolean; defaultValue?: unknown; validation?: unknown; visibility?: unknown; sortOrder: number };
export type FormSection = { sectionKey: string; label: string; sortOrder: number; layout: string; fields: FormField[] };
export type FormDraft = { moduleKey: string; formKey: string; label: string; sections: FormSection[]; rules?: Array<{ ruleKey: string; condition: unknown; effect: unknown; sortOrder?: number }> };
export type FormValidation = { valid: boolean; errors: Array<{ path: string; message: string }>; value?: FormDraft };
const data = <T>(response: { data?: { data?: T } & T }): T => apiData(response) as T;
export const listForms = async (moduleKey?: string) => data<unknown[]>(await api.get('/forms', { params: moduleKey ? { module: moduleKey } : {} }));
export const getForm = async (moduleKey: string, formKey: string, version?: number) => data<{ version: { schema: FormDraft; version: number; sections: FormSection[] } }>(await api.get(`/forms/${moduleKey}/${formKey}`, { params: version ? { version } : {} }));
export const validateForm = async (draft: FormDraft) => data<FormValidation>(await api.post('/forms/validate', draft));
export const publishForm = async (draft: FormDraft) => data<{ definitionId: string; version: number; status: string }>(await api.post('/forms', draft));
export const rollbackForm = async (moduleKey: string, formKey: string, version: number) => data<{ version: number }>(await api.post(`/forms/${moduleKey}/${formKey}/rollback`, { version }));
