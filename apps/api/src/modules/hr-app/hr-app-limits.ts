/**
 * For each address the HR app calls. A whole shop shares one internet address, and the limits count by that address, before
 * anybody is signed in: 100 people who check in at once must pass.
 */
export const HR_APP_LIMIT = { global: { ttl: 60_000, limit: 600 } };
