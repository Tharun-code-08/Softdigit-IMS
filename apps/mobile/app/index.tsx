import { useEffect, useState } from 'react';
import { Redirect, type Href } from 'expo-router';
import { useAuthStore } from '@/store/authStore';
import { needsSetup, startRoute } from '@/lib/auth/start-route';
import { loadPendingInvite } from '@/lib/auth/pending-invite';
import { useWorkspaceChoice } from '@/lib/auth/workspace-choice';
import { getLastApp } from '@/lib/apps/last-app';
import { phoneApp } from '@/lib/apps/manifest';
import { OpeningScreen } from '@/components/OpeningScreen';
import { worksOnlyForHr } from '@/lib/hr/who';
import { businessPending } from '@/lib/welcome';

/**
 * Where the app opens. Signed in, in this order: an invitation kept from before the sign-in
 * (P8), then which workspace this phone opens after a fresh sign-in (P7), then a new owner's
 * business details (asked once after the trial starts), then the usual start:
 * the app this person last used on this phone (2.1; the app's shell sends them on if they can no
 * longer open it, and Inventory sends someone with Accounting only there). Somebody who works only
 * for HR has one app, and startRoute opens it.
 * As the app opens, the person is only known from the phone. The pages of the app look again once the
 * server has said who they are now; the invitation and the set-up do not, so nobody is sent there before.
 */
export default function Index() {
  const accessToken = useAuthStore((s) => s.accessToken);
  const user = useAuthStore((s) => s.user);
  const isUnconfirmed = useAuthStore((s) => s.isUnconfirmed);
  const choosing = useWorkspaceChoice((s) => s.pending);
  const [invite, setInvite] = useState<string | null | undefined>(accessToken ? undefined : null);
  const [lastApp, setLastAppState] = useState<string | null | undefined>(accessToken ? undefined : null);
  const [business, setBusiness] = useState<string | null | undefined>(accessToken ? undefined : null);

  useEffect(() => {
    if (!accessToken) {
      setInvite(null);
      return;
    }
    let active = true;
    void businessPending().then((companyId) => {
      if (active) setBusiness(companyId);
    });
    void loadPendingInvite().then((token) => {
      if (active) setInvite(token);
    });
    if (user?.id) {
      void getLastApp(user.id).then((app) => {
        if (active) setLastAppState(app);
      });
    } else setLastAppState(null);
    return () => {
      active = false;
    };
  }, [accessToken, user?.id]);

  if (accessToken && user) {
    if (invite === undefined) return null;
    if (isUnconfirmed && (invite || choosing || needsSetup(user))) return <OpeningScreen />;
    if (invite) return <Redirect href={{ pathname: '/invite', params: { token: invite } } as Href} />;
    if (choosing && !needsSetup(user)) return <Redirect href={'/choose-workspace' as Href} />;
    if (business === undefined) return null;
    if (isUnconfirmed && business && business === user.companyId) return <OpeningScreen />;
    if (business && business === user.companyId && !needsSetup(user)) return <Redirect href={'/welcome/business' as Href} />;
    if (lastApp === undefined) return null;
    if ((lastApp === 'accounting' || lastApp === 'crm' || lastApp === 'hr') && !needsSetup(user) && !worksOnlyForHr(user)) return <Redirect href={phoneApp(lastApp).homeRoute} />;
  }
  return <Redirect href={startRoute(accessToken, user) as Href} />;
}
