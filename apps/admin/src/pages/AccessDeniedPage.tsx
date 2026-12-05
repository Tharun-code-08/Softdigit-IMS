import { isMountedInMainApp } from '@/lib/session';

/**
 * What everyone but a platform admin sees. It says nothing about what the page is or which
 * accounts may open it, and offers no sign-in.
 */
export function AccessDeniedPage() {
  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <div className="max-w-md space-y-4 rounded-xl border border-slate-200 bg-white p-8 text-center shadow-sm">
        <p className="text-sm font-medium text-slate-500">403</p>
        <h1 className="text-xl font-semibold">You don’t have access to this page</h1>
        {isMountedInMainApp() && (
          <a href="/" className="inline-block rounded-md border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-100">
            Go to SoftDigit
          </a>
        )}
      </div>
    </div>
  );
}
