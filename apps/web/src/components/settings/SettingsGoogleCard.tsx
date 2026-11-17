import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { getApiErrorMessage } from '@/lib/api-error';
import { ACCOUNT_SECURITY_KEY, startGoogleLink, useAccountSecurity } from '@/lib/account-security';
import { isDesktopApp } from '@/platform/desktop';

const RESULT_MESSAGES: Record<string, string> = {
  'subject-taken': 'That Google account is already connected to another user.',
  cancelled: 'Connecting Google was cancelled.',
};

/**
 * "Connect Google" for accounts created with a password: after one Google round trip the
 * person can sign in with either. The server attaches the Google identity only to the
 * signed-in account, and refuses one that belongs to someone else.
 */
export function SettingsGoogleCard() {
  const [params, setParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { data, isLoading } = useAccountSecurity();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  // Back from Google: show the result once, then tidy the URL.
  const handled = useRef('');
  useEffect(() => {
    const linked = params.get('google') === 'linked';
    const error = params.get('error');
    if (!linked && !error) return;
    // Handle each result once, even if the URL tidy-up has not landed yet.
    const result = `${linked}|${error}`;
    if (handled.current === result) return;
    handled.current = result;
    setNotice(linked ? { tone: 'ok', text: 'Google is connected. You can now sign in with Google.' }
      : { tone: 'error', text: RESULT_MESSAGES[error!] ?? 'Google could not be connected. Try again.' });
    if (linked) void queryClient.invalidateQueries({ queryKey: ACCOUNT_SECURITY_KEY });
    const next = new URLSearchParams(params);
    next.delete('google'); next.delete('error');
    setParams(next, { replace: true });
  }, [params, queryClient, setParams]);

  const connect = async () => {
    setBusy(true); setNotice(null);
    try { await startGoogleLink(); } catch (err) {
      setBusy(false);
      setNotice({ tone: 'error', text: getApiErrorMessage(err, 'Google could not be connected. Try again.') });
    }
  };

  return <Card>
    <CardHeader><CardTitle className="flex items-center gap-2 text-base">Google sign-in {data?.googleConnected && <Badge variant="secondary">Connected</Badge>}</CardTitle></CardHeader>
    <CardContent className="space-y-3 text-sm">
      {notice && <p role={notice.tone === 'error' ? 'alert' : 'status'} className={notice.tone === 'error' ? 'text-destructive' : 'text-emerald-700 dark:text-emerald-400'}>{notice.text}</p>}
      {isLoading ? <p className="text-muted-foreground">Checking…</p> : data?.googleConnected ? (
        <p>Signed in with Google as <strong>{data.googleEmail}</strong>. Your password still works too.</p>
      ) : isDesktopApp() ? (
        <p className="text-muted-foreground">Connect Google from the website; after that you can use it here too.</p>
      ) : (
        <>
          <p className="text-muted-foreground">Connect your Google account for faster sign-in. Your password keeps working.</p>
          <Button type="button" variant="outline" loading={busy} disabled={busy} onClick={() => void connect()}>Connect Google</Button>
        </>
      )}
    </CardContent>
  </Card>;
}
