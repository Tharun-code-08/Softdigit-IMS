/**
 * The app has one look, the light one, also on a phone in dark mode.
 *
 * `userInterfaceStyle: 'light'` alone comes too late on Android: expo-system-ui applies it while the first window is
 * being set up, and by then React Native has read "dark" and given the navigation bar white buttons, which stay. So the
 * application says it at its start, before there is a window.
 *
 * `forceDarkAllowed` is for phones that turn the colours of a light app round by themselves. The "expanded" dark theme of
 * Android 16 and later does not ask it: that is an aid for people who see badly, and it still darkens the app for them.
 */
const { AndroidConfig, withAndroidStyles, withMainApplication } = require('expo/config-plugins');

const DELEGATE = 'androidx.appcompat.app.AppCompatDelegate';
const LIGHT = `${DELEGATE}.setDefaultNightMode(${DELEGATE}.MODE_NIGHT_NO)`;
const START = /^([ \t]*)super\.onCreate\(\)[ \t]*$/m;

/** MainApplication.kt with the light look set first of all. Where that cannot be done, the build stops. */
function startsLight(source) {
  if (source.includes(LIGHT)) return source;
  if (!START.test(source)) throw new Error('with-light-only: MainApplication has no super.onCreate() to set the light look after.');
  return source.replace(START, (line, indent) => `${line}\n${indent}${LIGHT}`);
}

module.exports = function withLightOnly(config) {
  const started = withMainApplication(config, (mod) => {
    mod.modResults.contents = startsLight(mod.modResults.contents);
    return mod;
  });
  return withAndroidStyles(started, (mod) => {
    mod.modResults = AndroidConfig.Styles.assignStylesValue(mod.modResults, {
      add: true,
      parent: AndroidConfig.Styles.getAppThemeGroup(),
      name: 'android:forceDarkAllowed',
      value: 'false',
    });
    return mod;
  });
};
