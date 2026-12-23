import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ShieldCheck, X } from '@/components/ui/icons';
import { useAccountSecurity } from '@/lib/account-security';
import { isDesktopApp } from '@/platform/desktop';
import { useAuthStore } from '@/store/authStore';

const SNOOZE_MS = 14 * 24 * 3600_000;
type Kind = 'mfa' | 'google';

const key = (userId: string, kind: Kind) => `security-prompt:${userId}:${kind}`;

function snoozed(userId: string, kind: Kind): boolean {
  try {
    const at = Number(localStorage.getItem(key(userId, kind)));
    return Number.isFinite(at) && at > 0 && Date.now() - at < SNOOZE_MS;
  } catch {
    return false;
  }
}

function snooze(userId: string, kind: Kind) {
  try { localStorage.setItem(key(userId, kind), String(Date.now())); } catch { /* storage blocked: shows again next time */ }
}

/**
 * One gentle, dismissible prompt at a time. Two-step verification first, for the roles we
 * recommend it to (Google sign-ins do not force it); otherwise "Connect Google" for
 * accounts that only have a password. Dismissed prompts return after 14 days.
 */
export function AccountSecurityBanner() {
  const user = useAuthStore((s) => s.user);
  const done = (user?.onboardingStage ?? 'DONE') === 'DONE';
  const { data } = useAccountSecurity(Boolean(user) && done);
  const [dismissed, setDismissed] = useState<Kind | null>(null);
  if (!user || !data) return null;

  let kind: Kind | null = null;
  if (data.mfaRecommended && !data.mfaEnabled && !snoozed(user.id, 'mfa')) kind = 'mfa';
  else if (!data.googleConnected && !isDesktopApp() && !snoozed(user.id, 'google')) kind = 'google';
  if (!kind || dismissed === kind) return null;

  const close = () => { snooze(user.id, kind!); setDismissed(kind); };
  return (
    <div role="status" className="mb-3 flex items-start gap-3 rounded-lg border border-border bg-card px-3 py-2.5 text-sm max-sm:items-center max-sm:text-[13px] max-sm:leading-[18px]">
      <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
      <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
        <span>{kind === 'mfa'
          ? <><strong>Protect your account with two-step verification.</strong> <span className="max-sm:hidden">It takes a minute with an authenticator app.</span></>
          : <><strong>Sign in faster with Google.</strong> <span className="max-sm:hidden">Connect your Google account; your password keeps working.</span></>}</span>
        <Link to="/settings?tab=profile" className="inline-flex min-h-6 shrink-0 items-center text-xs font-semibold text-primary hover:underline">{kind === 'mfa' ? 'Turn it on' : 'Connect Google'}</Link>
      </div>
      <button type="button" aria-label="Dismiss" className="-my-1 -mr-1 flex h-7 w-7 max-md:-my-2 max-md:-mr-2 max-md:h-10 max-md:w-10 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground" onClick={close}><X className="h-4 w-4" aria-hidden="true" /></button>
    </div>
  );
}
