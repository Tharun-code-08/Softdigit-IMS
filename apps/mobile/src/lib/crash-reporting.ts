/**
 * Sends crash and error reports to Sentry, only in a build that was given its address
 * (EXPO_PUBLIC_SENTRY_DSN). Without it nothing here runs and errors stay on the phone.
 * What a report may hold is decided in lib/crash-scrub.
 */
import { applicationId, currentVariant, nativeBuild, nativeVersion, updateId } from '@/lib/app-info';
import { safeError, scrubEvent } from '@/lib/crash-scrub';
import { setErrorReporter } from '@/lib/error-reporting';

export const crashReportingOn = Boolean(process.env.EXPO_PUBLIC_SENTRY_DSN?.trim());

export function startCrashReporting(): void {
  if (!crashReportingOn) return;
  try {
    // Loaded only when wanted.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Sentry = require('@sentry/react-native') as typeof import('@sentry/react-native');
    const version = nativeVersion() ?? 'unknown';
    const build = nativeBuild() ?? '0';
    Sentry.init({
      dsn: process.env.EXPO_PUBLIC_SENTRY_DSN!.trim(),
      environment: currentVariant(),
      release: `${applicationId()}@${version}+${build}`,
      dist: build,
      sendDefaultPii: false,
      // Breadcrumbs hold console text, request addresses and the words on tapped buttons. A native
      // crash is sent without passing through this code, so the native collectors are off too.
      maxBreadcrumbs: 0,
      beforeBreadcrumb: () => null,
      enableAutoBreadcrumbTracking: false,
      enableNetworkBreadcrumbs: false,
      enableNetworkEventBreadcrumbs: false,
      enableActivityLifecycleBreadcrumbs: false,
      enableAppLifecycleBreadcrumbs: false,
      enableSystemEventBreadcrumbs: false,
      enableAppComponentBreadcrumbs: false,
      // No pictures of the screen, no copy of what is on it, no replays: what people type stays here.
      attachScreenshot: false,
      attachViewHierarchy: false,
      replaysSessionSampleRate: 0,
      replaysOnErrorSampleRate: 0,
      enableCaptureFailedRequests: false,
      enableAutoPerformanceTracing: false,
      enableUserInteractionTracing: false,
      beforeSend: (event) => scrubEvent(event),
    });
    Sentry.setTag('app_version', version);
    Sentry.setTag('app_build', build);
    Sentry.setTag('update_id', updateId() ?? 'built-in');
    setErrorReporter((report, error) => {
      // The crash service catches uncaught errors itself; sending them again would count them twice.
      if (report.source === 'global') return;
      const safe = safeError(error);
      // Each field of an answer that is another one (lib/answer-check) is a problem of its own, though all of them are told at the same place.
      const fingerprint = safe.name === 'AnswerMismatch' ? [safe.name, safe.message] : undefined;
      Sentry.captureException(safe, { tags: { source: report.source }, ...(fingerprint ? { fingerprint } : {}) });
    });
  } catch {
    // The app must start whether or not reports can be sent.
  }
}
