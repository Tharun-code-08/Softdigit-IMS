export const SUBSCRIPTION_LIFECYCLE_QUEUE = 'subscription-lifecycle';

export const SOFTDIGIT_PLATFORM = {
  // Set PLATFORM_GSTIN in production; never print a made-up tax ID.
  gstNumber: process.env.PLATFORM_GSTIN?.trim() || null,
  companyName: 'Softdigit Consulting',
  email: 'office@softdigitconsulting.com',
} as const;

export function marketingUnsubscribeUrl(baseUrl: string, companyId: string): string {
  return `${baseUrl}/upgrade?unsubscribe=1&company=${companyId}`;
}
