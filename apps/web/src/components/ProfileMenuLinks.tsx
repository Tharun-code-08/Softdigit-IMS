import { Compass, HelpCircle, LogOut, MessageCircle, Settings, UserCircle, CreditCard } from '@/components/ui/icons';
import { useWalkthroughStore } from '@/lib/walkthrough';
import { useSupportStore } from '@/lib/support-store';
import { useAuthStore } from '@/store/authStore';
import { isOrgAdminUser } from '@/lib/roles';
import { cn } from '@/lib/cn';
import { ThemeToggle } from '@/components/ThemeToggle';

type ProfileMenuLinksProps = {
  onNavigate: (path: string) => void;
  onLogout: () => void;
  /** Closes the menu (used when an item opens something instead of navigating). */
  onClose?: () => void;
  /** Sidebar uses slightly different hover colors on logout */
  variant?: 'header' | 'sidebar';
};

export function ProfileMenuLinks({
  onNavigate,
  onLogout,
  onClose,
  variant = 'header',
}: ProfileMenuLinksProps) {
  const startTour = useWalkthroughStore((s) => s.start);
  const openSupport = useSupportStore((s) => s.setOpen);
  const user = useAuthStore((s) => s.user);
  const canManageBilling = isOrgAdminUser(user) || user?.permissions?.includes('billing:manage');
  const itemClass =
    variant === 'sidebar'
      ? 'flex w-full items-center gap-2 px-4 py-2.5 text-sm text-foreground hover:bg-muted hover:text-foreground'
      : 'flex w-full items-center gap-2 px-4 py-2.5 text-sm text-foreground hover:bg-muted dark:text-slate-200 dark:hover:bg-slate-800';

  const logoutClass = cn(
    itemClass,
    variant === 'sidebar'
      ? 'text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 hover:text-rose-700'
      : 'text-destructive hover:bg-destructive/10',
  );

  return (
    <>
      <button type="button" onClick={() => onNavigate('/settings')} className={itemClass}>
        <UserCircle className="h-4 w-4" />
        My Profile
      </button>
      <button type="button" onClick={() => onNavigate('/help')} className={itemClass}>
        <HelpCircle className="h-4 w-4" />
        Help & Support
      </button>
      {/* Phones hide the floating support button unless a reply is waiting (mobile.css). */}
      <button type="button" onClick={() => { onClose?.(); openSupport(true); }} className={cn(itemClass, 'md:hidden')}>
        <MessageCircle className="h-4 w-4" />
        Support chat
      </button>
      <button type="button" onClick={() => { onClose?.(); startTour(); }} className={itemClass}>
        <Compass className="h-4 w-4" />
        Take the tour
      </button>
      {canManageBilling && <button type="button" onClick={() => onNavigate('/upgrade')} className={itemClass}>
        <CreditCard className="h-4 w-4" />
        Plan & Upgrade
      </button>}
      <button type="button" onClick={() => onNavigate('/settings')} className={itemClass}>
        <Settings className="h-4 w-4" />
        Settings
      </button>
      <button type="button" onClick={onLogout} className={logoutClass}>
        <LogOut className="h-4 w-4" />
        Sign Out
      </button>
      <div className="border-t border-border px-3 py-2"><p className="mb-1 text-xs text-muted-foreground">Appearance</p><ThemeToggle /></div>
    </>
  );
}
