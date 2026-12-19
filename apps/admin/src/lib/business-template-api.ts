import { api, unwrap } from './api';

export type BusinessTemplateOption = { key: string; label: string; industry: string };
export type WorkspaceBusinessTemplate = {
  /** The template the workspace runs on; null: none (the standard behaviour). */
  template: string | null;
  options: BusinessTemplateOption[];
  /** What the templates that change behaviour switch on, by key. */
  behaviour: Record<string, string>;
};

const path = (id: string) => `/platform/tenants/${encodeURIComponent(id)}/business-template`;

export const businessTemplateApi = {
  async get(companyId: string) {
    return unwrap<WorkspaceBusinessTemplate>((await api.get(path(companyId))).data);
  },
  async set(companyId: string, body: { template: string | null; reason: string }) {
    return unwrap<WorkspaceBusinessTemplate>((await api.put(path(companyId), body)).data);
  },
};
