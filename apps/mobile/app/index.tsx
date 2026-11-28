import { useEffect, useState } from 'react';
import { Redirect, type Href } from 'expo-router';
import { useAuthStore } from '@/store/authStore';
import { needsSetup, startRoute } from '@/lib/auth/start-route';
import { loadPendingInvite } from '@/lib/auth/pending-invite';
import { useWorkspaceChoice } from '@/lib/auth/workspace-choice';

/**
 * Where the app opens. Signed in, in this order: an invitation kept from before the sign-in
 * (P8), then which workspace this phone opens after a fresh sign-in (P7), then the usual start.
 */
export default function Index() {
  const accessToken = useAuthStore((s) => s.accessToken);
  const user = useAuthStore((s) => s.user);
  const choosing = useWorkspaceChoice((s) => s.pending);
  const [invite, setInvite] = useState<string | null | undefined>(accessToken ? undefined : null);

  useEffect(() => {
    if (!accessToken) {
      setInvite(null);
      return;
    }
    let active = true;
    void loadPendingInvite().then((token) => {
      if (active) setInvite(token);
    });
    return () => {
      active = false;
    };
  }, [accessToken]);

  if (accessToken && user) {
    if (invite === undefined) return null;
    if (invite) return <Redirect href={{ pathname: '/invite', params: { token: invite } } as Href} />;
    if (choosing && !needsSetup(user)) return <Redirect href={'/choose-workspace' as Href} />;
  }
  return <Redirect href={startRoute(accessToken, user) as Href} />;
}
