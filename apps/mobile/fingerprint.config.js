/**
 * What counts towards the runtime version that ties an over-the-air update to the builds it may
 * reach. The first six are Expo's usual skips (naming any replaces the list); `extra` is added
 * because it holds the server addresses and the build's label, which are not native code.
 */
/** @type {import('@expo/fingerprint').Config} */
module.exports = {
  sourceSkips: [
    'ExpoConfigRuntimeVersionIfString',
    'ExpoConfigVersions',
    'PackageJsonAndroidAndIosScriptsIfNotContainRun',
    'EasJson',
    'Easignore',
    'AutolinkingConfigPaths',
    'ExpoConfigExtraSection',
  ],
};
