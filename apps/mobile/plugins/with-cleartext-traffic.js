/**
 * Sets android:usesCleartextTraffic on the <application> element of the main
 * AndroidManifest.xml.
 *
 * Expo has no `android.usesCleartextTraffic` config key, and only debug builds
 * get cleartext from React Native's debug manifest. Without this, a release
 * build (EAS preview APK or `assembleRelease`) cannot reach an http:// API such
 * as 10.0.2.2 or a LAN address, and every request fails.
 */
const { withAndroidManifest } = require('expo/config-plugins');

module.exports = function withCleartextTraffic(config, { enabled = false } = {}) {
  return withAndroidManifest(config, (mod) => {
    const app = mod.modResults.manifest.application?.[0];
    if (app) {
      app.$['android:usesCleartextTraffic'] = enabled ? 'true' : 'false';
    }
    return mod;
  });
};
