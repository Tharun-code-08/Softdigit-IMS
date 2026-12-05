import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { buttonClass } from '@/components/ui/button';
import { useSession } from '@/lib/session';

export function AccessDeniedPage() {
  const { user, reason, clear } = useSession();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const needsMfa = reason === 'mfa_required' && user?.isPlatformAdmin;
  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <div className="max-w-md space-y-4 rounded-xl border border-slate-200 bg-white p-8 text-center shadow-sm">
        {needsMfa ? (
          <>
            <h1 className="text-xl font-semibold">Turn on two-step verification</h1>
            <p className="text-sm text-slate-600">
              Platform admin accounts must use two-step verification. Turn it on in the main app (Settings, Security), then
              sign in here again.
            </p>
          </>
        ) : (
          <>
            <h1 className="text-xl font-semibold">Access denied</h1>
            <p className="text-sm text-slate-600">
              {user?.email ?? 'This account'} is not a platform administrator. Platform admin access is granted only by the
              operations team.
            </p>
          </>
        )}
        <button
          type="button"
          onClick={() => {
            clear();
            queryClient.clear();
            navigate('/login', { replace: true });
          }}
          className={buttonClass('secondary')}
        >
          {needsMfa ? 'Back to sign in' : 'Sign in with another account'}
        </button>
      </div>
    </div>
  );
}
