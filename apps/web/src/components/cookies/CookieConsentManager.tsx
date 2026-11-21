import { useEffect, useMemo, useState } from 'react';
import { ShieldCheck } from '@/components/ui/icons';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { useCookieConsentStore } from '@/store/cookieConsentStore';

function CookiePreferencesDialog() {
  const { preferences, preferencesOpen, setPreferencesOpen, savePreferences } = useCookieConsentStore();
  const [functionalEnabled, setFunctionalEnabled] = useState(preferences.functional);
  const [analyticsEnabled, setAnalyticsEnabled] = useState(preferences.analytics);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (preferencesOpen) {
      setFunctionalEnabled(preferences.functional);
      setAnalyticsEnabled(preferences.analytics);
    }
  }, [preferences.analytics, preferences.functional, preferencesOpen]);

  const cookieRows = useMemo(
    () => [
      {
        category: 'Essential',
        enabled: true,
        description: 'Required for secure sign-in, CSRF protection, and saving your consent choice.',
        cookies: ['session_id', 'csrf_token', 'cookie_consent'],
      },
      {
        category: 'Functional',
        enabled: functionalEnabled,
        description: 'Used for convenience features like remembering a trusted browser and workspace.',
        cookies: ['remember_me', 'org_id'],
      },
      {
        category: 'Analytics',
        enabled: analyticsEnabled,
        description: 'Allows Google Analytics to measure how visitors use the marketing site.',
        cookies: ['_ga', '_gid', '_ga_*'],
      },
    ],
    [analyticsEnabled, functionalEnabled],
  );

  return (
    <Dialog open={preferencesOpen} onOpenChange={setPreferencesOpen}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Cookie Preferences</DialogTitle>
          <DialogDescription>
            Essential cookies keep the app secure. Functional and analytics cookies are optional
            and can be managed independently.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {cookieRows.map((row) => (
            <div key={row.category} className="rounded-2xl border border-border bg-muted p-4">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0 space-y-1">
                  <p className="text-sm font-semibold text-foreground">{row.category}</p>
                  <p className="text-sm text-muted-foreground">{row.description}</p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {row.cookies.map((cookieName) => (
                      <code
                        key={cookieName}
                        className="rounded-md border border-border bg-card px-2 py-1 text-xs text-foreground"
                      >
                        {cookieName}
                      </code>
                    ))}
                  </div>
                </div>
                {row.category === 'Essential' ? (
                  <div className="shrink-0 whitespace-nowrap rounded-full border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                    Always on
                  </div>
                ) : (
                  <div className="flex shrink-0 items-center gap-3">
                    <span className="text-sm font-medium text-foreground">
                      {row.enabled ? 'Enabled' : 'Disabled'}
                    </span>
                    <Switch
                      checked={row.enabled}
                      onCheckedChange={
                        row.category === 'Functional' ? setFunctionalEnabled : setAnalyticsEnabled
                      }
                      aria-label={`Enable ${row.category.toLowerCase()} cookies`}
                    />
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>

        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" onClick={() => setPreferencesOpen(false)} disabled={saving}>
            Cancel
          </Button>
          <Button
            type="button"
            onClick={async () => {
              setSaving(true);
              try {
                await savePreferences(functionalEnabled, analyticsEnabled);
              } finally {
                setSaving(false);
              }
            }}
            disabled={saving}
          >
            {saving ? 'Saving...' : 'Save preferences'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function CookieConsentManager() {
  const {
    preferences,
    setPreferencesOpen,
    acceptAll,
    acceptNecessaryOnly,
    syncFromCookies,
  } = useCookieConsentStore();
  const [acceptingAll, setAcceptingAll] = useState(false);
  const [acceptingNecessary, setAcceptingNecessary] = useState(false);

  useEffect(() => {
    syncFromCookies();
  }, [syncFromCookies]);

  return (
    <>
      {!preferences.decided ? (
        <div
          role="region"
          aria-labelledby="cookie-notice-title"
          className="pointer-events-none fixed inset-x-0 bottom-3 z-50 px-3 sm:bottom-4 sm:px-6"
        >
          <div className="pointer-events-auto mx-auto max-h-[calc(100dvh-1.5rem)] max-w-4xl overflow-y-auto rounded-3xl border border-white/10 bg-[#101010] text-white shadow-[0_28px_80px_rgba(2,6,23,0.45)] md:rounded-4xl">
            <div className="grid gap-6 p-5 md:grid-cols-[minmax(0,1fr)_240px] md:p-8">
              <div className="space-y-4 md:space-y-5">
                <div className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-400">
                    Cookie notice
                  </p>
                  <h2 id="cookie-notice-title" className="max-w-xl text-lg font-semibold leading-tight text-white sm:text-2xl md:text-3xl">
                    Before you dig in, a quick heads up.
                  </h2>
                  <p className="max-w-2xl text-sm leading-6 text-slate-300 md:leading-7">
                    We use essential cookies to keep your session secure. You can separately opt in
                    to functional cookies for convenience and analytics cookies for site usage
                    measurement.
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:gap-3">
                  <Button
                    type="button"
                    className="rounded-xl bg-white text-slate-950 hover:bg-slate-200"
                    disabled={acceptingAll || acceptingNecessary}
                    onClick={async () => {
                      setAcceptingAll(true);
                      try {
                        await acceptAll();
                      } finally {
                        setAcceptingAll(false);
                      }
                    }}
                  >
                    {acceptingAll ? 'Saving...' : 'Accept all'}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="rounded-xl border-slate-700 bg-transparent text-white hover:bg-slate-900"
                    disabled={acceptingAll || acceptingNecessary}
                    onClick={async () => {
                      setAcceptingNecessary(true);
                      try {
                        await acceptNecessaryOnly();
                      } finally {
                        setAcceptingNecessary(false);
                      }
                    }}
                  >
                    {acceptingNecessary ? 'Saving...' : 'Necessary only'}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="col-span-2 rounded-xl border-slate-700 bg-transparent text-white hover:bg-slate-900"
                    disabled={acceptingAll || acceptingNecessary}
                    onClick={() => setPreferencesOpen(true)}
                  >
                    Customise
                  </Button>
                </div>
              </div>
              <div className="relative hidden min-h-[180px] border-l border-slate-700 md:flex md:items-center md:justify-center">
                <div className="relative flex h-14 w-14 items-center justify-center rounded-full border border-white/15 bg-card/5">
                  <ShieldCheck className="h-6 w-6 text-slate-200" />
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      <CookiePreferencesDialog />
    </>
  );
}

export default CookieConsentManager;
