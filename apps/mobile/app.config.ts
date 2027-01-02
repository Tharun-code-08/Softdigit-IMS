import type { ExpoConfig } from 'expo/config';

const EAS_PROJECT_ID = '4b48c460-018d-41ec-bd1b-29e0a752bbff';

// Which build this is: set by each profile in eas.json. Empty for local development and checks.
// (Not EAS_BUILD_PROFILE: that is not set when an over-the-air update is published.)
const variant = process.env.APP_VARIANT?.trim() ?? '';
const isTest = variant === 'test' || variant === 'robot';
const isRelease = isTest || variant === 'production';

// A test or robot build works against the practice server only: it takes both addresses, never falls back to the live
// ones and refuses them. src/lib/build-variant.ts checks the same when the app starts: keep the two in step.
const givenApiUrl = process.env.EXPO_PUBLIC_API_URL?.trim();
const givenWebUrl = process.env.EXPO_PUBLIC_WEB_URL?.trim();
// softdigitconsulting.com and everything under it are the live service.
const isLiveAddress = (url: string) => {
  const host = /^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:[^/?#]*@)?([^/?#:]+)/i.exec(url)?.[1]?.toLowerCase().replace(/\.+$/, '') ?? '';
  return host === 'softdigitconsulting.com' || host.endsWith('.softdigitconsulting.com');
};
if (isTest) {
  for (const [name, url] of [
    ['EXPO_PUBLIC_API_URL', givenApiUrl],
    ['EXPO_PUBLIC_WEB_URL', givenWebUrl],
  ] as const) {
    if (!url) throw new Error(`${name} must be set for the ${variant} build (in its EAS environment).`);
    if (isLiveAddress(url)) throw new Error(`${name} names the live service: the ${variant} build takes a practice address only.`);
  }
}
const apiUrl = givenApiUrl || 'https://api.softdigitconsulting.com';
// The website, for the pages the app opens there (terms, privacy, two-step set-up).
const webUrl = givenWebUrl || 'https://app.softdigitconsulting.com';
if (isRelease && ![apiUrl, webUrl].every((url) => url.startsWith('https://'))) {
  throw new Error(`The ${variant} build takes https:// addresses only (EXPO_PUBLIC_API_URL, EXPO_PUBLIC_WEB_URL).`);
}

// http:// API URLs (LAN IP or 10.0.2.2) are for development only.
const allowCleartext = apiUrl.startsWith('http://') && !isRelease;

// The Firebase file is kept in EAS as a file variable, never in the repository.
const googleServicesFile = process.env.GOOGLE_SERVICES_JSON?.trim();

// Source maps for the crash service are uploaded only by a build that says where to.
const sentryOrganization = process.env.SENTRY_ORG?.trim();
const sentryProject = process.env.SENTRY_PROJECT?.trim();
const sentryPlugin: [string, Record<string, string>][] =
  process.env.EXPO_PUBLIC_SENTRY_DSN?.trim() && sentryOrganization && sentryProject
    ? [['@sentry/react-native/expo', { organization: sentryOrganization, project: sentryProject }]]
    : [];

// What iPhones say when they ask. The camera has one text for all the parts that use it: on an iPhone the last one named would count.
const cameraPermission = 'Allow SoftdigitIMS to use the camera to scan barcodes and papers, and to take photos of products, goods and bills.';
const photosPermission = 'Allow SoftdigitIMS to add photos that you choose, such as of products, damaged or returned goods, bills and papers for Ask AI.';

const config: ExpoConfig = {
  name: 'SoftdigitIMS',
  slug: 'retail-ims-mobile',
  owner: 'tharuncode',
  version: '1.0.0',
  orientation: 'portrait',
  // PNGs are rendered from assets/favicon.svg by scripts/render-icons.mjs.
  icon: './assets/icon.png',
  scheme: 'retailims',
  // One look, the light one, also on a phone in dark mode. expo-system-ui applies it on Android, and
  // plugins/with-light-only does what has to come before it. src/theme/light-only.test.ts holds it.
  userInterfaceStyle: 'light',
  // The New Architecture is the only one from SDK 55 (the newArchEnabled switch was removed).
  ios: {
    supportsTablet: true,
    bundleIdentifier: 'com.softdigit.retailims',
    buildNumber: '1',
    infoPlist: {
      // Only standard HTTPS/TLS is used.
      ITSAppUsesNonExemptEncryption: false,
    },
  },
  android: {
    package: 'com.softdigit.retailims',
    // Used by local builds; EAS manages it remotely (eas.json appVersionSource).
    versionCode: 1,
    adaptiveIcon: {
      foregroundImage: './assets/adaptive-icon.png',
      backgroundColor: '#2D2BB8',
    },
    // What is kept on the phone is left out of its backup to the Google account.
    allowBackup: false,
    // The app reads no text messages or contacts, records no sound and asks for no location.
    blockedPermissions: [
      'android.permission.READ_SMS',
      'android.permission.RECEIVE_SMS',
      'android.permission.SEND_SMS',
      'android.permission.RECEIVE_MMS',
      'android.permission.RECEIVE_WAP_PUSH',
      'android.permission.READ_CONTACTS',
      'android.permission.WRITE_CONTACTS',
      'android.permission.GET_ACCOUNTS',
      'android.permission.READ_CALL_LOG',
      'android.permission.WRITE_CALL_LOG',
      'android.permission.RECORD_AUDIO',
      'android.permission.ACCESS_FINE_LOCATION',
      'android.permission.ACCESS_COARSE_LOCATION',
      'android.permission.ACCESS_BACKGROUND_LOCATION',
      // From expo-screen-capture, to tell of a screenshot on Android 13; the app does not ask to be told.
      'android.permission.READ_MEDIA_IMAGES',
      // Drawing over other apps is for the development client's tools. 'development' is the one named: an update is
      // published without APP_VARIANT, and has to come to the same runtime version as the builds it is for.
      ...(variant === 'development' ? [] : ['android.permission.SYSTEM_ALERT_WINDOW']),
    ],
    ...(googleServicesFile ? { googleServicesFile } : {}),
  },
  plugins: [
    'expo-router',
    // From SDK 56 the native splash screen is set by this plugin (the top-level `splash` key was removed); same settings as before.
    ['expo-splash-screen', { image: './assets/splash-icon.png', resizeMode: 'contain', backgroundColor: '#ffffff' }],
    [
      'expo-secure-store',
      {
        faceIDPermission: 'Allow SoftdigitIMS to use Face ID to sign you in.',
      },
    ],
    [
      'expo-local-authentication',
      {
        faceIDPermission: 'Allow SoftdigitIMS to use Face ID to sign you in.',
      },
    ],
    [
      // Photos of products and goods, files of comments, and papers for Ask AI.
      'expo-image-picker',
      {
        photosPermission,
        cameraPermission,
        microphonePermission: false,
      },
    ],
    'expo-asset',
    'expo-font',
    'expo-file-system',
    [
      'expo-camera',
      {
        cameraPermission,
        // The camera scans and takes photos; do not ask for the microphone.
        recordAudioAndroid: false,
      },
    ],
    [
      'expo-notifications',
      {
        icon: './assets/notification-icon.png',
        color: '#2D2BB8',
        // The channel the app creates at start-up (src/lib/notifications.ts).
        defaultChannel: 'default',
      },
    ],
    // Continue with Google opens in the phone's secure browser tab (mobile P5).
    'expo-web-browser',
    [
      // Pictures from other apps, such as a bill from WhatsApp, go to Ask AI (app/(app)/share-in). Only what it can read: the phone lists the app for these kinds.
      'expo-sharing',
      { ios: { enabled: false }, android: { enabled: true, singleShareMimeTypes: ['image/*'], multipleShareMimeTypes: ['image/*'] } },
    ],
    './plugins/with-share-once',
    './plugins/with-app-shortcuts',
    ['./plugins/with-cleartext-traffic', { enabled: allowCleartext }],
    './plugins/with-light-only',
    './plugins/with-restore-key',
    // Dark signs in the status bar from the first window on: app/_layout.tsx sets them only once the sign-in has been read.
    ['expo-status-bar', { style: 'dark' }],
    ...sentryPlugin,
  ],
  experiments: {
    typedRoutes: true,
  },
  // Fixes without the store. An update only reaches builds whose native side matches it exactly
  // (the fingerprint), so it can never ask an older build for something it does not have.
  runtimeVersion: { policy: 'fingerprint' },
  updates: {
    url: `https://u.expo.dev/${EAS_PROJECT_ID}`,
    enabled: true,
    // Looked for at each start without holding it up: a new one is used from the next start.
    checkAutomatically: 'ON_LOAD',
    fallbackToCacheTimeout: 0,
  },
  extra: {
    apiUrl,
    webUrl,
    appVariant: variant,
    eas: {
      projectId: EAS_PROJECT_ID,
    },
  },
};

export default config;
