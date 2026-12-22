import { createPortal } from 'react-dom';
import { Link, useLocation } from 'react-router-dom';
import { Menu } from '@/components/ui/icons';
import { cn } from '@/lib/cn';
import { useAuthStore } from '@/store/authStore';
import { useMeConfig } from '@/hooks/use-me-config';
import { activeSidebarItem, sidebarItems } from '@/lib/simple-navigation';
import { trackNavOpen } from '@/lib/nav-analytics';

/** Main entries on the phone bar, in order; the rest of the sidebar opens from "Menu". */
const BAR_IDS = ['home', 'products', 'stock', 'selling'] as const;

/**
 * Phones only: a native-style bottom tab bar for the main routes the user may open,
 * plus a Menu tab that opens the full navigation drawer (every other module).
 * Portalled to <body> because the page wrapper has a transform, which would pin a
 * fixed bar to the page instead of the screen.
 */
export function MobileBottomNav({ onOpenMenu, menuOpen }: { onOpenMenu: () => void; menuOpen: boolean }) {
  const location = useLocation();
  const user = useAuthStore((s) => s.user);
  const meConfig = useMeConfig();
  const items = sidebarItems(user, meConfig);
  const active = activeSidebarItem(location.pathname, location.search);
  const tabs = BAR_IDS.map((id) => items.find((item) => item.id === id)).filter((item): item is NonNullable<typeof item> => Boolean(item));
  const onBar = tabs.some((tab) => tab.id === active);

  if (typeof document === 'undefined') return null;
  return createPortal(
    <nav className="m-bottom-nav no-print" aria-label="Main navigation (phone)" data-testid="mobile-bottom-nav">
      {tabs.map((tab) => {
        const Icon = tab.icon;
        const isActive = tab.id === active;
        return (
          <Link key={tab.id} to={tab.path} className={cn('m-bottom-tab', isActive && 'is-active')} aria-current={isActive ? 'page' : undefined} onClick={() => trackNavOpen(tab.path)}>
            <Icon size={22} aria-hidden="true" />
            <span>{tab.label}</span>
          </Link>
        );
      })}
      <button type="button" className={cn('m-bottom-tab', (menuOpen || (!onBar && active !== null)) && 'is-active')} aria-label="Open all modules" aria-expanded={menuOpen} onClick={onOpenMenu}>
        <Menu size={22} aria-hidden="true" />
        <span>Menu</span>
      </button>
    </nav>,
    document.body,
  );
}
