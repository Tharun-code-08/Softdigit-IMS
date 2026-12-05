import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AuthLayout } from '@/components/auth/AuthLayout';
import { ShieldAlert } from '@/components/ui/icons';
import { Button } from '@/components/ui/button';

const ATTEMPT_KEY = 'softdigit-admin-handoff';
const LOOP_WINDOW_MS = 10_000;

/**
 * The platform admin console is a separate app installed at /admin/ on this host (deploy.sh
 * copies apps/admin/dist there). Reaching /admin inside this app (after sign-in with
 * returnTo=/admin/, or a link) needs a full page load so the server serves that app instead.
 * If the server answers /admin/ with this app again, the console isn't installed: say so
 * instead of reloading forever.
 */
export function AdminConsoleHandoff() {
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    const last = Number(sessionStorage.getItem(ATTEMPT_KEY) ?? 0);
    if (Date.now() - last < LOOP_WINDOW_MS) {
      sessionStorage.removeItem(ATTEMPT_KEY);
      setMissing(true);
      return;
    }
    sessionStorage.setItem(ATTEMPT_KEY, String(Date.now()));
    window.location.replace('/admin/');
  }, []);

  if (!missing) return null;
  return (
    <AuthLayout>
      <div className="auth-form-heading">
        <ShieldAlert size={30} />
        <h1>The admin console isn’t available here</h1>
        <p>It hasn’t been installed on this server yet.</p>
      </div>
      <Button className="h-12 w-full rounded-xl" asChild>
        <Link to="/">Back to SoftDigit</Link>
      </Button>
    </AuthLayout>
  );
}
