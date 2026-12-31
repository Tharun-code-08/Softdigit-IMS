/** Meta's JavaScript SDK: it opens Meta's own sign-in window, and gives back a one-time code the server exchanges. */

const SDK_URL = 'https://connect.facebook.net/en_US/sdk.js';
const GRAPH_VERSION = 'v23.0';

type FacebookLoginResponse = { authResponse?: { code?: string } | null; status?: string };
export type FacebookSdk = {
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

/** The SDK, ready for this Meta app. */
export async function facebookSdk(appId: string): Promise<FacebookSdk> {
  const fb = await loadSdk();
  if (initialisedFor !== appId) {
    fb.init({ appId, autoLogAppEvents: true, xfbml: false, version: GRAPH_VERSION });
    initialisedFor = appId;
  }
  return fb;
}

export class FacebookSignInCancelled extends Error {}

/** A Facebook Login for Business sign-in with one saved configuration: it decides what is asked for. */
export async function signInWithFacebook(appId: string, configId: string): Promise<string> {
  const fb = await facebookSdk(appId);
  return new Promise<string>((resolve, reject) => {
    fb.login(
      (response) => {
        const code = response.authResponse?.code;
        if (code) resolve(code);
        else reject(new FacebookSignInCancelled('The Facebook sign-in was closed.'));
      },
      { config_id: configId, response_type: 'code', override_default_response_type: true },
    );
  });
}
