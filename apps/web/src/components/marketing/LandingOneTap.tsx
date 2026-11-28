import { useEffect } from 'react';
import { mountGoogleSignIn } from '@/lib/google-identity';
import { GOOGLE_HANDOFF_PATH, getGoogleConfigOnce, signInForAppHandoff } from '@/lib/google-onboarding';
import { appOrigin, isMarketingOnlyHost } from '@/lib/marketing-links';
import { isDesktopApp } from '@/platform/desktop';
import { useLandingSession } from '@/hooks/use-landing-session';

/**
 * Google One Tap on the landing page, for visitors who are not signed in. It shows only
 * Google's own prompt ("Continue as …"), never a button: the Sign in links stay as they are.
 *
 * After a tap, the API keeps the sign-in for the app's domain and the browser moves to the
 * app's continuation page, which finishes it there: straight into the app for an existing
 * account, the two-step code if that is on, or "No account yet" with Create account (it
 * never creates an account by itself). Any failure is quiet: Sign in still works.
 */
export function LandingOneTap() {
  const session = useLandingSession();
  const skip = session.signedIn || isDesktopApp();

  useEffect(() => {
    if (skip) return;
    let cleanup: (() => void) | undefined;
    let cancelled = false;
    void (async () => {
      try {
        const config = await getGoogleConfigOnce();
        if (cancelled || !config.oneTap) return;
        cleanup = await mountGoogleSignIn({
          clientId: config.oneTap.clientId,
          nonce: config.oneTap.nonce,
          context: 'signin',
          onCredential: (credential) => {
            void signInForAppHandoff(credential)
              .then(() => {
                const base = isMarketingOnlyHost() ? appOrigin() : '';
                window.location.assign(`${base}${GOOGLE_HANDOFF_PATH}`);
              })
              .catch(() => undefined);
          },
        });
        if (cancelled) cleanup();
      } catch {
        // Google unavailable or not configured: the landing page works without One Tap.
      }
    })();
    return () => { cancelled = true; cleanup?.(); };
  }, [skip]);

  return null;
}
