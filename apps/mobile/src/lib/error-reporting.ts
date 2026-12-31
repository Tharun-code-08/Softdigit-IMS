/**
 * Single place every unexpected error goes through: render errors caught by
 * ErrorBoundary, uncaught JS errors, and anything code reports by hand.
 *
 * lib/crash-reporting plugs the crash service in here, when the build has one:
 * `setErrorReporter` takes a function that forwards the report.
 */
export type ErrorSource = 'boundary' | 'global' | 'manual';

export type ErrorReport = {
  message: string;
  stack?: string;
  source: ErrorSource;
  /** True when the JS runtime considered the error fatal. */
  fatal: boolean;
  /** ISO timestamp. */
  at: string;
  context?: Record<string, unknown>;
};

/** `error` is the thing that was thrown, for a reporter that reads it itself. */
type Reporter = (report: ErrorReport, error: unknown) => void;

const MAX_RECENT = 20;
const recent: ErrorReport[] = [];
let reporter: Reporter | null = null;

export function setErrorReporter(next: Reporter | null): void {
  reporter = next;
}

/** Most recent reports, newest first. Kept in memory for a support/diagnostics view. */
export function getRecentErrors(): readonly ErrorReport[] {
  return recent;
}

export function clearRecentErrors(): void {
  recent.length = 0;
}

function toReport(error: unknown, source: ErrorSource, fatal: boolean, context?: Record<string, unknown>): ErrorReport {
  const isError = error instanceof Error;
  return {
    message: isError ? error.message : String(error),
    stack: isError ? error.stack : undefined,
    source,
    fatal,
    at: new Date().toISOString(),
    context,
  };
}

/** Records an error. Never throws: reporting must not become a second failure. */
export function reportError(
  error: unknown,
  options: { source?: ErrorSource; fatal?: boolean; context?: Record<string, unknown> } = {},
): void {
  try {
    const report = toReport(error, options.source ?? 'manual', options.fatal ?? false, options.context);
    recent.unshift(report);
    if (recent.length > MAX_RECENT) recent.length = MAX_RECENT;
    if (reporter) {
      reporter(report, error);
    } else if (__DEV__) {
      console.error(`[${report.source}] ${report.message}`);
    }
  } catch {
    // Swallow: there is nowhere left to report to.
  }
}

type GlobalHandler = (error: unknown, isFatal?: boolean) => void;
type ErrorUtilsLike = {
  getGlobalHandler?: () => GlobalHandler | undefined;
  setGlobalHandler: (handler: GlobalHandler) => void;
};

let installed = false;

/**
 * Routes uncaught JS errors through reportError, then hands them to whatever
 * handler was there before (React Native's red box in development, its
 * default crash behaviour in release). Safe to call more than once.
 */
export function installGlobalErrorHandlers(
  errorUtils: ErrorUtilsLike | undefined = (globalThis as { ErrorUtils?: ErrorUtilsLike }).ErrorUtils,
): void {
  if (installed || !errorUtils) return;
  installed = true;
  const previous = errorUtils.getGlobalHandler?.();
  errorUtils.setGlobalHandler((error, isFatal) => {
    reportError(error, { source: 'global', fatal: !!isFatal });
    previous?.(error, isFatal);
  });
}

/** Test helper. */
export function resetErrorReportingForTests(): void {
  installed = false;
  reporter = null;
  recent.length = 0;
}
