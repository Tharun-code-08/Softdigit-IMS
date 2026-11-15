import { RequestContextStore } from './request-context';

/** Response header carrying the request's warnings: a URI-encoded JSON array of messages. */
export const WARNINGS_HEADER = 'X-Warnings';

/**
 * Warnings for whoever made the request, about something that went through anyway (an expense posted over a budget
 * set to warn). The WarningsHeaderInterceptor sends them back in the X-Warnings header of a successful response, and
 * the web app shows them; outside a request (a job) they go nowhere.
 */
export const RequestWarnings = {
  /** Records a warning; a later one under the same key replaces it, so a retried transaction warns once. */
  set(key: string, message: string): void {
    const context = RequestContextStore.get();
    if (!context) return;
    (context.warnings ??= new Map()).set(key, message);
  },
  list(): string[] {
    return [...(RequestContextStore.get()?.warnings?.values() ?? [])];
  },
};

/** The header value for a list of warnings (header values must stay ASCII, so the JSON is URI-encoded). */
export const encodeWarnings = (warnings: string[]): string => encodeURIComponent(JSON.stringify(warnings));
