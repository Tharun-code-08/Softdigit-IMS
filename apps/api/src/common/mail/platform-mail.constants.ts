export const PLATFORM_MAIL_QUEUE = 'platform-mail';
export const PLATFORM_MAIL_ATTEMPTS = 5;
/** First retry after this long; each next one waits twice as long (30 s, 1 m, 2 m, 4 m). */
export const PLATFORM_MAIL_BACKOFF_MS = 30_000;
