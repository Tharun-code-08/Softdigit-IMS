/**
 * Meta's Embedded Signup for WhatsApp, in the browser. Meta's JavaScript SDK opens its own
 * popup; the business picks or creates its WhatsApp Business account and number there. The
 * popup gives back two things separately: a one-time code (from FB.login) and the account and
 * number ids (a message event). Both are needed; the server exchanges the code.
 */

const SDK_URL = 'https://connect.facebook.net/en_US/sdk.js';
const GRAPH_VERSION = 'v23.0';

type FacebookLoginResponse = { authResponse?: { code?: string } | null; status?: string };
type FacebookSdk = {
  init: (options: Record<string, unknown>) => void;
  login: (callback: (response: FacebookLoginResponse) => void, options: Record<string, unknown>) => void;
};

declare global {
  interface Window {
    FB?: FacebookSdk;
    fbAsyncInit?: () => void;
  }
}

let sdkPromise: Promise<FacebookSdk> | null = null;
let initialisedFor: string | null = null;

function loadSdk(): Promise<FacebookSdk> {
  if (window.FB) return Promise.resolve(window.FB);
  if (sdkPromise) return sdkPromise;
  sdkPromise = new Promise<FacebookSdk>((resolve, reject) => {
    window.fbAsyncInit = () => (window.FB ? resolve(window.FB) : reject(new Error('Meta sign-up did not load')));
    const script = document.createElement('script');
    script.src = SDK_URL;
    script.async = true;
    script.defer = true;
    script.crossOrigin = 'anonymous';
    script.onerror = () => {
      sdkPromise = null;
      reject(new Error('Meta sign-up could not be loaded. Check your connection or ad blocker and try again.'));
    };
    document.body.appendChild(script);
  });
  return sdkPromise;
}

export type EmbeddedSignupResult = { code: string; wabaId: string; phoneNumberId: string; mode: 'CLOUD' | 'COEXISTENCE' };

export class EmbeddedSignupCancelled extends Error {}

/** Whether a message came from Meta's popup (facebook.com or a subdomain). */
export function isFacebookOrigin(origin: string): boolean {
  try {
    const host = new URL(origin).hostname;
    return host === 'facebook.com' || host.endsWith('.facebook.com');
  } catch {
    return false;
  }
}

type SessionInfo = { wabaId: string; phoneNumberId: string; coexistence: boolean } | { cancelled: true } | null;

/** Reads Meta's WA_EMBEDDED_SIGNUP message: the finished account and number, a cancel, or nothing. */
export function parseSessionMessage(raw: unknown): SessionInfo {
  let data: { type?: string; event?: string; data?: { waba_id?: string; phone_number_id?: string } };
  try {
    data = typeof raw === 'string' ? JSON.parse(raw) : (raw as typeof data);
  } catch {
    return null;
  }
  if (!data || data.type !== 'WA_EMBEDDED_SIGNUP') return null;
  if (data.event === 'CANCEL' || data.event === 'ERROR') return { cancelled: true };
  if (typeof data.event === 'string' && data.event.startsWith('FINISH') && data.data?.waba_id && data.data.phone_number_id) {
    return {
      wabaId: String(data.data.waba_id),
      phoneNumberId: String(data.data.phone_number_id),
      coexistence: data.event === 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING',
    };
  }
  return null;
}

/**
 * Opens Meta's popup. `keepBusinessApp` starts the flow for a number that stays in the WhatsApp
 * Business app (coexistence); otherwise the number moves to the Cloud API.
 */
export async function runEmbeddedSignup(options: { appId: string; configId: string; keepBusinessApp: boolean }): Promise<EmbeddedSignupResult> {
  const fb = await loadSdk();
  if (initialisedFor !== options.appId) {
    fb.init({ appId: options.appId, autoLogAppEvents: true, xfbml: false, version: GRAPH_VERSION });
    initialisedFor = options.appId;
  }

  return new Promise<EmbeddedSignupResult>((resolve, reject) => {
    let code: string | null = null;
    let session: { wabaId: string; phoneNumberId: string; coexistence: boolean } | null = null;
    let settled = false;

    const finish = (error?: Error) => {
      if (settled) return;
      if (error) {
        settled = true;
        window.removeEventListener('message', onMessage);
        reject(error);
        return;
      }
      if (code && session) {
        settled = true;
        window.removeEventListener('message', onMessage);
        resolve({
          code,
          wabaId: session.wabaId,
          phoneNumberId: session.phoneNumberId,
          mode: session.coexistence || options.keepBusinessApp ? 'COEXISTENCE' : 'CLOUD',
        });
      }
    };

    function onMessage(event: MessageEvent) {
      if (!isFacebookOrigin(event.origin)) return;
      const info = parseSessionMessage(event.data);
      if (!info) return;
      if ('cancelled' in info) {
        finish(new EmbeddedSignupCancelled('WhatsApp connection was cancelled.'));
        return;
      }
      session = info;
      finish();
    }
    window.addEventListener('message', onMessage);

    fb.login(
      (response) => {
        const given = response.authResponse?.code;
        if (!given) {
          finish(new EmbeddedSignupCancelled('WhatsApp connection was cancelled.'));
          return;
        }
        code = given;
        // The account details normally arrive first; give them a moment if they have not.
        setTimeout(() => {
          if (!session) finish(new Error('Meta did not say which WhatsApp number was chosen. Please try again.'));
        }, 10_000);
        finish();
      },
      {
        config_id: options.configId,
        response_type: 'code',
        override_default_response_type: true,
        extras: {
          setup: {},
          featureType: options.keepBusinessApp ? 'whatsapp_business_app_onboarding' : '',
          sessionInfoVersion: '3',
        },
      },
    );
  });
}
