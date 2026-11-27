import { useNavigate } from 'react-router-dom';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { AppLauncher } from '@/components/ui/icons';
import { menuIcons } from '@/config/iconMap';
import { cn } from '@/lib/cn';
import { useLauncherStore } from '@/lib/apps/launcher-store';
import { rememberSidebarApp, useSidebarApp } from '@/lib/apps/sidebar-app';

/**
 * The app launcher (apps plan S3): one tile per app this user may open (Inventory,
 * Accounting, Compliance, Admin), the current one marked. A tile switches the
 * sidebar to that app and opens its home: its first page the user can open.
 */
export function ApplicationLauncher() {
  const open = useLauncherStore(s => s.open);
  const setOpen = useLauncherStore(s => s.setOpen);
  const navigate = useNavigate();
  const { app: current, apps } = useSidebarApp();
  return <>
    <button className="erp-launcher-trigger" type="button" aria-label="Open application launcher" onClick={() => setOpen(true)} aria-haspopup="dialog"><AppLauncher size={20} aria-hidden="true" /></button>
    <Dialog open={open} onOpenChange={setOpen}><DialogContent className="erp-launcher-dialog sm:max-w-3xl">
      <div><DialogTitle>Your applications</DialogTitle><DialogDescription>Choose an app to work in.</DialogDescription></div>
      <div className="erp-launcher-list" data-testid="app-launcher">{apps.map(app => {
        const Icon = menuIcons[app.icon];
        const isCurrent = app.id === current?.id;
        return <button key={app.id} type="button" className={cn(isCurrent && 'launcher-current')} aria-current={isCurrent ? 'true' : undefined}
          onClick={() => { setOpen(false); rememberSidebarApp(app.id); navigate(app.homePath); }}>
          <span className="erp-app-icon" aria-hidden="true"><Icon size={23} /></span><span><strong>{app.title}</strong><small>{app.description}</small></span>
        </button>;
      })}</div>
    </DialogContent></Dialog>
  </>;
}
