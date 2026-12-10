/** The queue that checks, every few minutes, which domains the provider has now verified. */
export const SENDER_DOMAIN_QUEUE = 'sender-domain-check';
export const SENDER_DOMAIN_CHECK_CRON = '*/10 * * * *';

/** The provider gives up on a domain whose DKIM records it cannot find for 72 hours; so do we. */
export const SES_VERIFY_WINDOW_MS = 72 * 60 * 60 * 1000;

/** The most domains one check run looks at, so a long backlog never holds the queue. */
export const SENDER_DOMAIN_CHECK_BATCH = 100;

/** Where the DKIM records point when the provider does not name the zone itself (it does, per identity: SigningHostedZone). Read from the platform's own domain in Mumbai. */
export const DKIM_TARGET_SUFFIX = 'dkim.amazonses.com';

/** The subdomain a workspace's mail "comes from" for bounces (MAIL FROM), so SPF lines up with its own domain. */
export const MAIL_FROM_LABEL = 'bounce';

export type DnsRecord = { purpose: 'dkim' | 'mail_from_mx' | 'mail_from_spf' | 'dmarc'; type: 'CNAME' | 'MX' | 'TXT'; host: string; value: string; priority?: number; required: boolean };
