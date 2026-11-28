/**
 * Google Identity Services (One Tap and the "Sign in with Google" button). The script is
 * loaded on demand, like Turnstile and Razorpay. The credential it returns is verified on
 * the server; nothing here trusts it.
 */
type CredentialResponse = { credential?: string };
type GoogleAccountsId = {
  initialize: (options: Record<string, unknown>) => void;
  prompt: () => void;
  renderButton: (parent: HTMLElement, options: Record<string, unknown>) => void;
  cancel: () => void;
};
type Gis = { accounts: { id: GoogleAccountsId } };

declare global {
  interface Window { google?: Gis }
}

const SCRIPT_ID = 'google-identity-services';
const SCRIPT_SRC = 'https://accounts.google.com/gsi/client';

export function loadGoogleIdentity(): Promise<Gis> {
  if (window.google?.accounts?.id) return Promise.resolve(window.google);
  const existing = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null;
  return new Promise((resolve, reject) => {
    const done = () => (window.google?.accounts?.id ? resolve(window.google) : reject(new Error('Google sign-in is unavailable.')));
    const failed = () => reject(new Error('Google sign-in could not load.'));
    if (existing) {
      existing.addEventListener('load', done);
      existing.addEventListener('error', failed);
      return;
    }
    const script = document.createElement('script');
    script.id = SCRIPT_ID;
    script.src = SCRIPT_SRC;
    script.async = true;
    script.onload = done;
    script.onerror = () => { script.remove(); failed(); };
    document.head.appendChild(script);
  });
}

/**
 * Sets up One Tap and renders the button into `button` (no button: One Tap only). `onCredential` receives the ID
 * token; the nonce came from the server and Google binds it into the token.
 * Returns a cleanup that dismisses One Tap.
 */
export async function mountGoogleSignIn(args: {
  clientId: string;
  nonce: string;
  button?: HTMLElement | null;
  context: 'signin' | 'signup';
  onCredential: (credential: string) => void;
  oneTap?: boolean;
}): Promise<() => void> {
  const gis = await loadGoogleIdentity();
  gis.accounts.id.initialize({
    client_id: args.clientId,
    nonce: args.nonce,
    context: args.context,
    ux_mode: 'popup',
    auto_select: false,
    cancel_on_tap_outside: true,
    use_fedcm_for_prompt: true,
    itp_support: true,
    callback: (response: CredentialResponse) => { if (response.credential) args.onCredential(response.credential); },
  });
  if (args.button) {
    gis.accounts.id.renderButton(args.button, {
      type: 'standard', theme: 'outline', size: 'large', shape: 'rectangular', logo_alignment: 'left',
      text: args.context === 'signup' ? 'signup_with' : 'continue_with',
      width: Math.min(400, Math.max(240, args.button.clientWidth || 360)),
    });
  }
  if (args.oneTap !== false) gis.accounts.id.prompt();
  return () => gis.accounts.id.cancel();
}
