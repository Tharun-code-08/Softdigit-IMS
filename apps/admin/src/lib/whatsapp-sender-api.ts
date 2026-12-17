import { api, unwrap } from './api';

export type SenderTemplate = { kind: string; label: string; status: string; rejectedReason: string | null };
export type SenderOption = {
  phoneNumberId: string;
  source: 'PLATFORM' | 'OWN' | 'SHARED';
  verifiedName: string | null;
  displayPhone: string | null;
  templates: SenderTemplate[];
  ready: boolean;
};
export type WorkspaceSender = {
  choice: string | null;
  current: string | null;
  options: SenderOption[];
  platformMissing: boolean;
};

const path = (id: string) => `/platform/tenants/${encodeURIComponent(id)}/whatsapp-sender`;

export const whatsAppSenderApi = {
  async get(companyId: string) {
    return unwrap<WorkspaceSender>((await api.get(path(companyId))).data);
  },
  async checkTemplates(companyId: string, phoneNumberId: string) {
    return unwrap<WorkspaceSender>((await api.post(`${path(companyId)}/templates`, { phoneNumberId })).data);
  },
  async set(companyId: string, body: { phoneNumberId: string | null; reason: string }) {
    return unwrap<WorkspaceSender>((await api.put(path(companyId), body)).data);
  },
};
