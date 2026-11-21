import { api } from './client';
import { apiData } from '@/lib/api-data';
const data = <T>(response: { data?: { data?: T } & T }): T => apiData(response) as T;
export type IndustryTemplate = { key: string; label: string; industry: string; visibility: string; version: number; source: string };
export type TemplatePreview = { key: string; version: number; valid: boolean; issues: Array<{ path: string; message: string }>; baseVersion: number; changes: Array<{ path: string; action: string }>; leavesPublishedConfigUntouched: boolean };
export const listTemplates = async () => data<IndustryTemplate[]>(await api.get('/industry-templates'));
export const previewTemplate = async (key: string, version?: number) => data<TemplatePreview>(await api.post(`/industry-templates/${key}/preview`, { version }));
export const installTemplate = async (key: string, version?: number, acceptedPaths?: string[]) => data<{ appliedToDraft: string[]; publishedConfigChanged: boolean }>(await api.post(`/industry-templates/${key}/install`, { version, acceptedPaths }));
