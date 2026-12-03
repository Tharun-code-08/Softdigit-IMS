import { useEffect, useLayoutEffect, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { CheckCircle2, ShieldAlert, XCircle } from '@/components/ui/icons';
import { portalPost } from '@/lib/portal-api';

type PreviewResult = {
  supplierName: string;
  supplierCode: string;
  requestedByName: string | null;
  alreadyDeleted: boolean;
};

type ConfirmResult = {
  success: boolean;
  alreadyDeleted?: boolean;
  supplierName: string;
  supplierCode: string;
  message: string;
};

type PageState = 'previewing' | 'confirm' | 'deleting' | 'success' | 'error';

const INCOMPLETE_LINK =
  'This confirmation link is incomplete. Open the link from the email again, or ask for a new one.';

/**
 * Takes the emailed token out of the address bar once it has been read, so it is not
 * left in browser history or sent on as a Referer. The router keeps its own copy of the
 * location, which is where the token was read from.
 */
function removeTokenFromAddressBar() {
  const url = new URL(window.location.href);
  if (!url.searchParams.has('token')) return;
  url.searchParams.delete('token');
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
}

export function SupplierDeleteConfirmPage() {
  const [searchParams] = useSearchParams();
  const [token] = useState(() => searchParams.get('token') ?? '');
  const [state, setState] = useState<PageState>(token ? 'previewing' : 'error');
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [result, setResult] = useState<ConfirmResult | null>(null);
  const [error, setError] = useState(token ? '' : INCOMPLETE_LINK);

  // Before any request leaves the page (layout effects run before the preview effect).
  useLayoutEffect(() => {
    removeTokenFromAddressBar();
  }, []);

  // Opening the page only shows what would be deleted: mail scanners and link
  // previews that open it must not delete the supplier.
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    portalPost<PreviewResult>('/suppliers/confirm-deletion/preview', { token })
      .then((data) => {
        if (cancelled) return;
        setPreview(data);
        setState('confirm');
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : 'Could not check this confirmation link');
        setState('error');
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  // Deletion runs only on an explicit click, with the token in the request body.
  const confirmDeletion = async () => {
    setState('deleting');
    try {
      const data = await portalPost<ConfirmResult>('/suppliers/confirm-deletion', { token });
      setResult(data);
      setState('success');
    } catch (e) {
      setState('error');
      setError(e instanceof Error ? e.message : 'Confirmation failed');
    }
  };

  return (
    <div className="min-h-screen bg-muted">
      <header className="bg-slate-900 px-4 py-4 text-white">
        <div className="flex items-center gap-2.5">
          <span className="text-sm font-bold text-white">SoftdigitIMS</span>
          <span className="text-[11px] text-slate-300">Supplier deletion confirmation</span>
        </div>
      </header>

      <main className="mx-auto max-w-md px-4 py-12">
        <div className="rounded-xl border border-border bg-card p-8 shadow-xs text-center">
          {state === 'previewing' && (
            <>
              <div className="mx-auto mb-4 h-10 w-10 animate-pulse rounded-full bg-slate-200 dark:bg-slate-800" />
              <p role="status" className="text-muted-foreground">Checking the confirmation link…</p>
            </>
          )}

          {state === 'confirm' && preview && preview.alreadyDeleted && (
            <>
              <CheckCircle2 className="mx-auto mb-4 h-14 w-14 text-emerald-600 dark:text-emerald-400" />
              <h1 className="text-xl font-semibold text-foreground">Already deleted</h1>
              <p className="mt-2 text-sm text-muted-foreground">
                <span className="font-medium">{preview.supplierName}</span>
                <span className="text-muted-foreground"> ({preview.supplierCode})</span>
              </p>
              <p className="mt-4 text-sm text-muted-foreground">Supplier was already deleted.</p>
            </>
          )}

          {state === 'confirm' && preview && !preview.alreadyDeleted && (
            <>
              <ShieldAlert className="mx-auto mb-4 h-14 w-14 text-amber-600 dark:text-amber-400" />
              <h1 className="text-xl font-semibold text-foreground">Delete this supplier?</h1>
              <p className="mt-2 text-sm text-muted-foreground">
                <span className="font-medium">{preview.supplierName}</span>
                <span className="text-muted-foreground"> ({preview.supplierCode})</span>
              </p>
              {preview.requestedByName && (
                <p className="mt-1 text-xs text-muted-foreground">Requested by {preview.requestedByName}</p>
              )}
              <p className="mt-4 text-sm text-muted-foreground">
                This removes the supplier from active lists. It cannot be undone.
              </p>
              <button
                type="button"
                onClick={confirmDeletion}
                className="mt-6 inline-flex items-center justify-center rounded-md bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700"
              >
                Delete supplier
              </button>
            </>
          )}

          {state === 'deleting' && (
            <>
              <div className="mx-auto mb-4 h-10 w-10 animate-pulse rounded-full bg-slate-200 dark:bg-slate-800" />
              <p role="status" className="text-muted-foreground">Deleting supplier…</p>
            </>
          )}

          {state === 'success' && result && (
            <>
              <CheckCircle2 className="mx-auto mb-4 h-14 w-14 text-emerald-600 dark:text-emerald-400" />
              <h1 className="text-xl font-semibold text-foreground">
                {result.alreadyDeleted ? 'Already deleted' : 'Deleted successfully'}
              </h1>
              <p className="mt-2 text-sm text-muted-foreground">
                <span className="font-medium">{result.supplierName}</span>
                <span className="text-muted-foreground"> ({result.supplierCode})</span>
              </p>
              <p className="mt-4 text-sm text-muted-foreground">{result.message}</p>
              <p className="mt-4 text-xs text-muted-foreground">
                RFQs, purchase orders, and other records keep their historical supplier name.
              </p>
            </>
          )}

          {state === 'error' && (
            <>
              <XCircle className="mx-auto mb-4 h-14 w-14 text-destructive" />
              <h1 className="text-xl font-semibold text-foreground">Confirmation failed</h1>
              <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-300">{error}</p>
              <p className="mt-4 flex items-center justify-center gap-2 text-xs text-muted-foreground">
                <ShieldAlert className="h-4 w-4" />
                Request a new link from the Suppliers page.
              </p>
            </>
          )}

          <Link
            to="/login"
            className="mt-8 inline-block py-1 text-sm font-medium text-primary hover:underline"
          >
            Go to SoftdigitIMS
          </Link>
        </div>
      </main>
    </div>
  );
}
