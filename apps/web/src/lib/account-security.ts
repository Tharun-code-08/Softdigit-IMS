import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';

export type AccountSecurity = {
  mfaEnabled: boolean;
  /** Owners, admins and accountants: two-step is recommended (Google sign-ins do not force it). */
  mfaRecommended: boolean;
  googleConnected: boolean;
  googleEmail: string | null;
};

export const ACCOUNT_SECURITY_KEY = ['account-security'] as const;

export function useAccountSecurity(enabled = true) {
  return useQuery({
    queryKey: ACCOUNT_SECURITY_KEY,
    enabled,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const response = await api.get('/auth/account-security');
      return ((response.data as { data?: AccountSecurity }).data ?? response.data) as AccountSecurity;
    },
  });
}

/** Starts "Connect Google": Google, then back to Settings with ?google=linked or ?error=. */
export async function startGoogleLink() {
  const response = await api.post('/auth/google/link/start');
  const data = ((response.data as { data?: { authorizationUrl: string } }).data ?? response.data) as { authorizationUrl: string };
  const url = new URL(data.authorizationUrl);
  if (url.protocol !== 'https:' || url.hostname !== 'accounts.google.com') throw new Error('Unexpected authentication destination.');
  window.location.assign(url.href);
}
