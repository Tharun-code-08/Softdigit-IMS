/** The queue campaign emails go through, one job per recipient. */
export const MARKETING_MAIL_QUEUE = 'marketing-mail';

/** Emails a second. Far under the provider's rate, so a campaign never crowds out sign-in codes. */
export const MARKETING_SEND_RATE_PER_SECOND = 5;

/** The largest audience one campaign is sent to; a bigger list is refused rather than half sent. */
export const MARKETING_MAX_AUDIENCE = 20_000;

export const MARKETING_SEGMENTS = ['all', 'trial', 'paid'] as const;
export type MarketingSegment = (typeof MARKETING_SEGMENTS)[number];
