import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { BrandLogo } from '@/components/BrandLogo';
import { ShellNotices } from '@/components/ShellNotices';
import { Button } from '@/components/ui/button';
import { Toaster } from '@/components/ui/sonner';
import { WorkspaceSwitcher } from '@/components/WorkspaceSwitcher';
import { useMeConfigSync } from '@/hooks/use-me-config';
import { useSignOut } from '@/hooks/use-sign-out';
import { useAuthStore } from '@/store/authStore';

/**
 * The frame of the account pages for somebody who works only for HR. It stands outside the lock of the HR pages, because
 * two-step verification, which opens them, is set up here.
 */
export function HrAccountLayout({ children }: { children: ReactNode }) {
  const hasOtherCompanies = useAuthStore((s) => (s.user?.workspaces?.length ?? 0) > 1);
  const { signOut, signingOut } = useSignOut();
  useMeConfigSync();
  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="sticky top-0 z-30 border-b border-border bg-card print:hidden">
        {/* On a phone the links go on in a second line, and never under “Sign out”. */}
        <div className="flex min-h-16 items-center gap-2 px-4 py-2 sm:gap-3 sm:px-6">
          <BrandLogo size={28} iconOnly />
          <nav aria-label="Account" className="flex min-w-0 flex-1 flex-wrap items-center gap-2 sm:gap-3">
            <Button asChild variant="outline" size="sm"><Link to="/hr">Back to HR</Link></Button>
            <Button asChild variant="ghost" size="sm"><Link to="/settings">My profile</Link></Button>
            <Button asChild variant="ghost" size="sm"><Link to="/notifications">Notifications</Link></Button>
          </nav>
          <Button variant="ghost" size="sm" disabled={signingOut} onClick={() => void signOut()}>Sign out</Button>
        </div>
      </header>
      <main className="mx-auto w-full max-w-[1400px] flex-1 p-4 sm:p-6">
        <ShellNotices />
        {hasOtherCompanies && <div className="mb-4 overflow-hidden rounded-2xl border border-border bg-card"><WorkspaceSwitcher /></div>}
        {children}
      </main>
      <Toaster />
    </div>
  );
}
