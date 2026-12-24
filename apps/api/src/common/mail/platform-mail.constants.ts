export const PLATFORM_MAIL_QUEUE = 'platform-mail';
export const PLATFORM_MAIL_ATTEMPTS = 5;
/** First retry after this long; each next one waits twice as long (30 s, 1 m, 2 m, 4 m). */
export const PLATFORM_MAIL_BACKOFF_MS = 30_000;

/**
 * How long platform mail waits for its provider, in milliseconds: to connect, and then for every answer. A send that
 * waits longer fails, and is tried again like any other failed send. A message leaves as one large write, which has to be
 * out within one to two times the `socketTimeout`: 5 Mbit/s are enough for the largest file that is emailed (a backup of
 * 20 MB).
 */
export const PLATFORM_MAIL_WAITS = { connectionTimeout: 15_000, socketTimeout: 60_000 };
