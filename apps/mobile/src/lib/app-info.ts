/**
 * What the installed app says about itself. The version and build number come from the native
 * app, not the settings file: an over-the-air update changes the latter but not the build.
 */
import * as Application from 'expo-application';
import Constants from 'expo-constants';
import * as Updates from 'expo-updates';
import { appVersionValue } from '@/lib/app-version';
import { buildVariant, type BuildVariant } from '@/lib/build-variant';

export const PACKAGE_NAME = 'com.softdigit.retailims';

export function nativeVersion(): string | null {
  return Application.nativeApplicationVersion ?? Constants.expoConfig?.version ?? null;
}

export function nativeBuild(): string | null {
  return Application.nativeBuildVersion ?? null;
}

/** "1.0.0+123", sent with every request. */
export function appVersion(): string | null {
  return appVersionValue(nativeVersion(), nativeBuild());
}

export function applicationId(): string {
  return Application.applicationId ?? PACKAGE_NAME;
}

export function currentVariant(): BuildVariant {
  const extra = Constants.expoConfig?.extra as { appVariant?: unknown } | undefined;
  return buildVariant(Updates.channel, extra?.appVariant, __DEV__);
}

/** The over-the-air update running now; null while the code is the one built into the app. */
export function updateId(): string | null {
  return Updates.isEmbeddedLaunch ? null : (Updates.updateId ?? null);
}
