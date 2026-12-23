import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { editIn, useOptimisticMutation } from '@/lib/optimistic';

export type EmailSenderStatus = 'PENDING' | 'VERIFIED' | 'FAILED';

export type EmailSenderRow = {
  id: string;
  displayName: string;
  email: string;
  senderType: 'CUSTOM_DOMAIN' | 'PUBLIC_DOMAIN';
  isPrimary: boolean;
  status: EmailSenderStatus;
  verifiedAt: string | null;
  domainId: string | null;
  smtpConfigured?: boolean;
  smtpLastVerifiedAt?: string | null;
  smtpRequired?: boolean;
  /** Verified because the mail provider verified its domain: it sends through SoftdigitIMS and needs no mail server. */
  sendsThroughSoftdigit?: boolean;
  isPublicDomain?: boolean;
};

/** One DNS record the owner publishes at their domain host. */
export type OwnDomainRecord = {
  purpose: 'dkim' | 'mail_from_mx' | 'mail_from_spf' | 'dmarc';
  type: 'CNAME' | 'MX' | 'TXT';
  host: string;
  value: string;
  priority?: number;
  required: boolean;
};

/** A domain connected for sending through SoftdigitIMS: where the mail provider's check stands. */
export type OwnDomainSetup = {
  domain: string;
  method: 'ses_dkim';
  status: 'pending' | 'verified' | 'failed';
  verifiedForSending: boolean;
  dkimStatus: string | null;
  mailFromStatus: string | null;
  checkedAt: string | null;
  error: string | null;
  records: OwnDomainRecord[];
};

export type EmailSenderDomainRow = {
  id: string;
  domain: string;
  status: EmailSenderStatus;
  verifiedAt: string | null;
  dkimHost: string;
  dkimValue: string;
  /** `ses_dkim`: connected for sending through SoftdigitIMS (see `ownDomain`); `txt_token`: the older check for an own mail server. */
  method?: 'ses_dkim' | 'txt_token';
  ownDomain?: OwnDomainSetup | null;
  senders: EmailSenderRow[];
};

export type EmailSendersResponse = {
  platform: {
    configured: boolean;
    from: string;
    replyTo: string;
    bcc: string;
    guidance: string;
  };
  companyName: string;
  ownDomainSending?: { enabled: boolean; allowed: boolean; canConnect: boolean };
  customDomains: EmailSenderDomainRow[];
  publicSenders: EmailSenderRow[];
  primarySenderId: string | null;
};

const keys = {
  all: ['email-senders'] as const,
};

export function useEmailSenders() {
  return useQuery({
    queryKey: keys.all,
    queryFn: async () => {
      const res = await api.get('/settings/email-notifications/senders');
      return apiData(res) as EmailSendersResponse;
    },
  });
}

export function useCreateEmailSender() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: { displayName: string; email: string }) => {
      const res = await api.post('/settings/email-notifications/senders', payload);
      return apiData(res) as EmailSenderRow;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}

/** Shows a change to the senders, wherever they are listed; null takes a sender off. */
const sendersIn = (change: (sender: EmailSenderRow) => EmailSenderRow | null) =>
  editIn<EmailSendersResponse>(keys.all, (data) => {
    const apply = (rows: EmailSenderRow[]) => rows.map(change).filter((row): row is EmailSenderRow => row !== null);
    const customDomains = data.customDomains.map((domain) => ({ ...domain, senders: apply(domain.senders) }));
    const publicSenders = apply(data.publicSenders);
    const primary = [...publicSenders, ...customDomains.flatMap((domain) => domain.senders)].find((row) => row.isPrimary);
    return { ...data, customDomains, publicSenders, primarySenderId: primary?.id ?? null };
  });

export function useUpdateEmailSender() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (payload: { id: string; displayName?: string; isPrimary?: boolean }) => {
      const res = await api.patch(`/settings/email-notifications/senders/${payload.id}`, payload);
      return apiData(res) as EmailSenderRow;
    },
    optimistic: ({ id, ...input }) =>
      sendersIn((sender) => (sender.id === id ? { ...sender, displayName: input.displayName ?? sender.displayName, isPrimary: input.isPrimary ?? sender.isPrimary } : input.isPrimary ? { ...sender, isPrimary: false } : sender)),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}

export function useDeleteEmailSender() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (id: string) => {
      await api.delete(`/settings/email-notifications/senders/${id}`);
    },
    optimistic: (id) => sendersIn((sender) => (sender.id === id ? null : sender)),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}

export function useValidateEmailDomain() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (domain: string) => {
      const res = await api.post(
        `/settings/email-notifications/senders/domains/${encodeURIComponent(domain)}/validate`,
      );
      return apiData(res);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}

export function useFetchDomainDkim() {
  return useMutation({
    mutationFn: async (domain: string) => {
      const res = await api.get(
        `/settings/email-notifications/senders/domains/${encodeURIComponent(domain)}/dkim`,
      );
      return apiData(res);
    },
  });
}

export function useConnectOwnDomain() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (domain: string) => {
      const res = await api.post('/settings/email-notifications/senders/own-domain', { domain });
      return apiData(res) as OwnDomainSetup;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}

export function useCheckOwnDomain() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (domain: string) => {
      const res = await api.post(`/settings/email-notifications/senders/domains/${encodeURIComponent(domain)}/ses/check`);
      return apiData(res) as OwnDomainSetup;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}

export function useRestartOwnDomain() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (domain: string) => {
      const res = await api.post(`/settings/email-notifications/senders/domains/${encodeURIComponent(domain)}/ses/restart`);
      return apiData(res) as OwnDomainSetup;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}

export function useDisconnectOwnDomain() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (domain: string) => {
      await api.delete(`/settings/email-notifications/senders/domains/${encodeURIComponent(domain)}/ses`);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}

export function useSendSenderVerification() {
  return useMutation({
    mutationFn: async (senderId: string) => {
      const res = await api.post(`/settings/email-notifications/senders/${senderId}/send-verification`);
      return apiData(res);
    },
  });
}

export function useVerifySenderOtp() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: { senderId: string; otpCode: string }) => {
      const res = await api.post(`/settings/email-notifications/senders/${payload.senderId}/verify-otp`, {
        otpCode: payload.otpCode,
      });
      return apiData(res) as EmailSenderRow;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}

export type ConfigureSenderSmtpPayload = {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  password: string;
};

export function useConfigureSenderSmtp() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: { senderId: string } & ConfigureSenderSmtpPayload) => {
      const { senderId, ...body } = payload;
      const res = await api.put(`/settings/email-notifications/senders/${senderId}/smtp`, body);
      return apiData(res) as EmailSenderRow;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}

export function useTestSenderSmtp() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: { senderId: string } & ConfigureSenderSmtpPayload) => {
      const { senderId, ...body } = payload;
      const res = await api.post(`/settings/email-notifications/senders/${senderId}/smtp/test`, body);
      return apiData(res);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}
