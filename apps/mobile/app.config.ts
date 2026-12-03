import type { ExpoConfig } from 'expo/config';

// Default to the production API so shipped/EAS builds work without a .env
// (EXPO_PUBLIC_API_URL in .env overrides this for local dev against localhost).
const apiUrl = process.env.EXPO_PUBLIC_API_URL ?? 'https://softdigitconsulting.com';

// http:// API URLs (LAN IP or 10.0.2.2) are for dev/preview builds only;
// EAS production builds must talk to the HTTPS API.
const allowCleartext = apiUrl.startsWith('http://') && process.env.EAS_BUILD_PROFILE !== 'production';

const config: ExpoConfig = {
  name: 'SoftdigitIMS',
  slug: 'retail-ims-mobile',
  owner: 'tharuncode',
  version: '0.0.1',
  orientation: 'portrait',
  // PNGs are rendered from assets/favicon.svg by scripts/render-icons.mjs.
  icon: './assets/icon.png',
  scheme: 'retailims',
  // Follows the phone's light/dark setting (expo-system-ui applies it on Android).
  userInterfaceStyle: 'automatic',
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
      // Mobile 3.4: photos of goods returned to a supplier.
      'expo-image-picker',
      {
        photosPermission: 'Allow SoftdigitIMS to attach photos of returned goods.',
        cameraPermission: 'Allow SoftdigitIMS to take photos of returned goods.',
        microphonePermission: false,
      },
    ],
    'expo-asset',
    'expo-font',
    'expo-file-system',
    [
      'expo-camera',
      {
        cameraPermission: 'Allow SoftdigitIMS to use the camera to scan product barcodes.',
        // The camera only scans barcodes; do not ask for the microphone.
        recordAudioAndroid: false,
      },
    ],
    [
      'expo-notifications',
      {
        icon: './assets/notification-icon.png',
        color: '#2D2BB8',
      },
    ],
    // Continue with Google opens in the phone's secure browser tab (mobile P5).
    'expo-web-browser',
    ['./plugins/with-cleartext-traffic', { enabled: allowCleartext }],
  ],
  experiments: {
    typedRoutes: true,
  },
  updates: {
    enabled: false,
  },
  extra: {
    apiUrl,
    // The website, for steps the app sends people to (finish sign-up, two-step set-up).
    webUrl: process.env.EXPO_PUBLIC_WEB_URL ?? apiUrl,
    eas: {
      projectId: '4b48c460-018d-41ec-bd1b-29e0a752bbff',
    },
  },
};

export default config;
