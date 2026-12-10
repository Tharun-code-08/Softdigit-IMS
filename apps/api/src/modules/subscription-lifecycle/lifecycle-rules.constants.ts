export const SUBSCRIPTION_LIFECYCLE_QUEUE = 'subscription-lifecycle';

export const PLATFORM_TEMPLATE_PREFIX = 'platform_';

export const TRIAL_FEATURE_CHECKLIST = [
  'login',
  'product_created',
  'gr_posted',
  'gi_posted',
  'report_viewed',
  'user_invited',
  'dashboard_viewed',
] as const;

export type TrialFeatureKey = (typeof TRIAL_FEATURE_CHECKLIST)[number];

export type LifecycleCampaignKind =
  | 'welcome'
  | 'paid_engagement'
  | 'renewal'
  | 'paid_ended'
  | 'dunning'
  | 'payment_followup'
  | 'trial_nurture'
  | 'trial_inactive'
  | 'trial_edu'
  | 'trial_expiry'
  | 'trial_expired'
  | 'pricing_notice';

export type LifecycleCampaignDefinition = {
  key: string;
  kind: LifecycleCampaignKind;
  /** Days since reference date (trial start, paid activation, etc.) */
  dayOffset?: number;
  /** Days before expiry (trial or subscription end) */
  daysBeforeExpiry?: number;
  /** Days after the paid subscription's end date */
  daysAfterExpiry?: number;
  /** Days after a failed payment on which this reminder goes out, while the order is still unpaid */
  daysAfterFailure?: number;
  /** Days after trial expiry */
  daysAfterTrialExpiry?: number;
  /** Only on 1st of month */
  monthlyOnFirst?: boolean;
  /** Requires paid plan */
  paidOnly?: boolean;
  /** Requires trial plan */
  trialOnly?: boolean;
  /** Marketing email — honor opt-out */
  marketing?: boolean;
  /** Transactional — always send */
  transactional?: boolean;
  title: string;
  subtitle?: string;
  paragraphs: string[];
  bullets?: string[];
  ctaPath?: string;
  ctaLabel?: string;
};

export const LIFECYCLE_CAMPAIGNS: LifecycleCampaignDefinition[] = [
  {
    key: 'platform_subscription_welcome',
    kind: 'welcome',
    paidOnly: true,
    transactional: true,
    title: 'Welcome',
    paragraphs: [],
  },
  {
    key: 'platform_trial_welcome',
    kind: 'welcome',
    trialOnly: true,
    // A billing email ("your trial has started"): sent even to workspaces that turned off product tips.
    transactional: true,
    title: 'Trial welcome',
    paragraphs: [],
  },
  // The 2027 price change, sent once to each paying workspace by the Control Center's switch-over step.
  {
    key: 'platform_pricing_notice',
    kind: 'pricing_notice',
    paidOnly: true,
    transactional: true,
    title: 'Our plans and prices are changing',
    paragraphs: [
      'From {{effectiveOn}}, SoftdigitIMS has two plans, Starter and Growth, both billed yearly. You are on {{planName}} and your plan is paid until {{endsOn}}. Nothing changes for you until then, and everything you have paid for stays yours.',
      'When you renew for a year, your first yearly payment is half price: {{renewalPrice}} plus GST for your plan, instead of {{newPrice}}. The discount is applied for you at checkout.',
      'Your data stays yours. You can export it at any time from Settings.',
      'Questions? Reply to this email, or write to us and we will call you.',
    ],
    ctaPath: '/upgrade?renew=1',
    ctaLabel: 'See the new plans',
  },
  // Paid engagement
  {
    key: 'paid_day_1',
    kind: 'paid_engagement',
    dayOffset: 1,
    paidOnly: true,
    marketing: true,
    title: 'Getting started with SoftdigitIMS',
    subtitle: 'Day 1 tips',
    paragraphs: [
      'Thanks for choosing SoftdigitIMS. Here are quick wins to set up your workspace today.',
    ],
    bullets: [
      'Add your first products and warehouses',
      'Invite team members from Settings',
      'Create a purchase order to track inbound stock',
    ],
    ctaPath: '/dashboard',
    ctaLabel: 'Open dashboard',
  },
  {
    key: 'paid_day_3',
    kind: 'paid_engagement',
    dayOffset: 3,
    paidOnly: true,
    marketing: true,
    title: 'Explore inventory workflows',
    paragraphs: ['By now you can streamline goods receipts and issues across plants.'],
    bullets: ['Post goods receipts against POs', 'Track stock balances in real time'],
    ctaPath: '/goods-receipts',
    ctaLabel: 'Manage receipts',
  },
  {
    key: 'paid_day_7',
    kind: 'paid_engagement',
    dayOffset: 7,
    paidOnly: true,
    marketing: true,
    title: 'Unlock procurement features',
    paragraphs: ['Use RFQs and supplier portal to simplify vendor collaboration.'],
    ctaPath: '/rfqs',
    ctaLabel: 'View RFQs',
  },
  {
    key: 'paid_day_14',
    kind: 'paid_engagement',
    dayOffset: 14,
    paidOnly: true,
    marketing: true,
    title: 'Sales and billing on SoftdigitIMS',
    paragraphs: ['Create sales orders, quotations, and customer invoices from one place.'],
    ctaPath: '/sales-orders',
    ctaLabel: 'Sales orders',
  },
  {
    key: 'paid_day_30',
    kind: 'paid_engagement',
    dayOffset: 30,
    paidOnly: true,
    marketing: true,
    title: 'One month with SoftdigitIMS',
    paragraphs: ['Review reports and backups to keep operations running smoothly.'],
    ctaPath: '/reports',
    ctaLabel: 'View reports',
  },
  {
    key: 'paid_monthly_update',
    kind: 'paid_engagement',
    monthlyOnFirst: true,
    paidOnly: true,
    marketing: true,
    title: 'Your monthly SoftdigitIMS update',
    paragraphs: ['Here is a quick summary of features you can use this month.'],
    ctaPath: '/dashboard',
    ctaLabel: 'Go to app',
  },
  // Renewal reminders. Plans do not renew by themselves (payments are one-off), so the wording
  // says when the plan ends and asks for a renewal.
  ...([3, 1, 0] as const).flatMap((days) => [
    {
      key: `renewal_monthly_${days}`,
      kind: 'renewal' as const,
      daysBeforeExpiry: days,
      paidOnly: true,
      transactional: true,
      title: days === 0 ? 'Your plan ends today' : `Your plan ends in ${days} day${days === 1 ? '' : 's'}`,
      paragraphs: ['Your SoftdigitIMS plan is paid until {{endsOn}}. Renew before then to keep full access for your team.'],
      ctaPath: '/upgrade?renew=1',
      ctaLabel: 'Renew now',
    },
  ]),
  ...([30, 15, 7, 3, 1, 0] as const).flatMap((days) => [
    {
      key: `renewal_yearly_${days}`,
      kind: 'renewal' as const,
      daysBeforeExpiry: days,
      paidOnly: true,
      transactional: true,
      title: days === 0 ? 'Your yearly plan ends today' : `Your yearly plan ends in ${days} day${days === 1 ? '' : 's'}`,
      paragraphs: ['Your yearly SoftdigitIMS plan is paid until {{endsOn}}. Renew before then to keep full access for your team.'],
      ctaPath: '/upgrade?renew=1',
      ctaLabel: 'Renew subscription',
    },
  ]),
  {
    key: 'paid_ended',
    kind: 'paid_ended',
    daysAfterExpiry: 1,
    paidOnly: true,
    transactional: true,
    title: 'Your plan has ended',
    paragraphs: [
      'Your SoftdigitIMS plan ended on {{endsOn}}. Your team can keep working for a few more days; after that the workspace becomes read-only: everyone can still sign in and see everything, but nothing new can be added until you renew.',
      'Your data is kept. Renew any time to carry on where you left off.',
    ],
    ctaPath: '/upgrade?renew=1',
    ctaLabel: 'Renew plan',
  },
  // Data-deletion warnings: a plan that stays unrenewed for 12 months has its data deleted (by a platform admin,
  // after these two notices). 335 and 350 days after the end are 11 and 11½ months.
  ...([
    { n: 1, days: 335, when: 'about a month', lead: 'Your SoftdigitIMS plan ended on {{endsOn}} and has not been renewed. Twelve months after that date, about a month from now, we will delete your workspace and its data.' },
    { n: 2, days: 350, when: 'about two weeks', lead: 'This is the last reminder: your SoftdigitIMS plan ended on {{endsOn}} and has not been renewed. We will delete your workspace and its data in about two weeks.' },
  ] as const).map(({ n, days, lead }) => ({
    key: `data_deletion_warning_${n}`,
    kind: 'paid_ended' as const,
    daysAfterExpiry: days,
    paidOnly: true,
    transactional: true,
    title: n === 1 ? 'Your data will be deleted in about a month' : 'Your data will be deleted in about two weeks',
    paragraphs: [
      lead,
      'To keep it, renew your plan and everything is back exactly as you left it. To keep a copy, sign in and export your data from Settings; sign-in and export keep working while the workspace is read-only.',
      'If you want your data deleted sooner, reply to this email and we will do it.',
    ],
    ctaPath: '/upgrade?renew=1',
    ctaLabel: 'Renew plan',
  })),
  // Dunning
  {
    key: 'dunning_immediate',
    kind: 'dunning',
    transactional: true,
    title: 'Payment failed',
    paragraphs: ['We could not process your subscription payment. Please update your payment method.'],
    ctaPath: '/upgrade?renew=1',
    ctaLabel: 'Retry payment',
  },
  {
    key: 'dunning_1d',
    kind: 'dunning',
    transactional: true,
    title: 'Reminder: payment failed',
    paragraphs: ['Your subscription payment is still pending. Retry to avoid interruption.'],
    ctaPath: '/upgrade?renew=1',
    ctaLabel: 'Retry payment',
  },
  {
    key: 'dunning_3d',
    kind: 'dunning',
    transactional: true,
    title: 'Action required: subscription payment',
    paragraphs: ['Please complete payment within the next few days to keep your account active.'],
    ctaPath: '/upgrade?renew=1',
    ctaLabel: 'Pay now',
  },
  {
    key: 'dunning_7d',
    kind: 'dunning',
    transactional: true,
    title: 'Subscription suspended',
    paragraphs: ['Your account has been suspended due to failed payment. Renew to restore access.'],
    ctaPath: '/upgrade?renew=1',
    ctaLabel: 'Restore access',
  },
  {
    key: 'dunning_14d',
    kind: 'dunning',
    transactional: true,
    title: 'Subscription expired',
    paragraphs: ['Your subscription has expired. Your data is retained — renew anytime to continue.'],
    ctaPath: '/upgrade?renew=1',
    ctaLabel: 'Renew subscription',
  },
  // Reminders for a payment that failed and was never completed (sent by day, see sendPaymentFollowUps). The five
  // dunning mails above follow the number of failed attempts; these follow the calendar and say only what is true
  // whatever state the workspace is in.
  {
    key: 'payment_followup_1d',
    kind: 'payment_followup',
    daysAfterFailure: 1,
    transactional: true,
    title: 'Your subscription payment did not go through',
    paragraphs: [
      'Your SoftdigitIMS subscription payment on {{failedOn}} did not go through, so your plan has not been updated.',
      'You can try again from the billing page. If your bank declined it, try another card or UPI.',
    ],
    ctaPath: '/upgrade?renew=1',
    ctaLabel: 'Pay now',
  },
  {
    key: 'payment_followup_3d',
    kind: 'payment_followup',
    daysAfterFailure: 3,
    transactional: true,
    title: 'Your subscription payment is still pending',
    paragraphs: [
      'We have not received the subscription payment that failed on {{failedOn}}. Pay now to keep your plan, or reply to this email if you need help.',
    ],
    ctaPath: '/upgrade?renew=1',
    ctaLabel: 'Pay now',
  },
  {
    key: 'payment_followup_7d',
    kind: 'payment_followup',
    daysAfterFailure: 7,
    transactional: true,
    title: 'Last reminder: subscription payment',
    paragraphs: [
      'A week has passed since your subscription payment failed on {{failedOn}}. This is the last reminder we will send about it.',
      'You can pay any time from the billing page, or reply to this email and we will help.',
    ],
    ctaPath: '/upgrade?renew=1',
    ctaLabel: 'Pay now',
  },
  // Trial nurture
  ...([1, 3, 7, 14, 21, 30, 45, 60, 75, 90] as const).map((day) => ({
    key: `trial_day_${day}`,
    kind: 'trial_nurture' as const,
    dayOffset: day,
    trialOnly: true,
    marketing: true,
    title: `Day ${day}: make the most of your trial`,
    paragraphs: [`You are on day ${day} of your SoftdigitIMS trial. Keep building momentum.`],
    ctaPath: day <= 7 ? '/products' : day <= 30 ? '/purchase-orders' : '/reports',
    ctaLabel: 'Continue setup',
  })),
  {
    key: 'trial_inactive_7d',
    kind: 'trial_inactive',
    marketing: true,
    trialOnly: true,
    title: 'We miss you on SoftdigitIMS',
    paragraphs: ['You have not signed in recently. Here are features waiting for you.'],
    ctaPath: '/dashboard',
    ctaLabel: 'Sign in',
  },
  {
    key: 'trial_edu_inventory',
    kind: 'trial_edu',
    marketing: true,
    trialOnly: true,
    title: 'Set up your inventory',
    paragraphs: ['Create products and track stock across warehouses in minutes.'],
    ctaPath: '/products',
    ctaLabel: 'Add products',
  },
  {
    key: 'trial_edu_purchase',
    kind: 'trial_edu',
    marketing: true,
    trialOnly: true,
    title: 'Streamline purchasing',
    paragraphs: ['Create purchase orders and receive goods against them.'],
    ctaPath: '/purchase-orders',
    ctaLabel: 'Create PO',
  },
  {
    key: 'trial_edu_reports',
    kind: 'trial_edu',
    marketing: true,
    trialOnly: true,
    title: 'Insights from day one',
    paragraphs: ['Run stock and sales reports to understand your business.'],
    ctaPath: '/reports',
    ctaLabel: 'View reports',
  },
  ...([7, 3, 1] as const).map((days) => ({
    key: `trial_expiry_${days}`,
    kind: 'trial_expiry' as const,
    daysBeforeExpiry: days,
    trialOnly: true,
    transactional: true,
    title: days === 1 ? 'Trial ends tomorrow' : `Trial ends in ${days} days`,
    paragraphs: ['Choose a plan to keep your data and continue using SoftdigitIMS.'],
    ctaPath: '/upgrade',
    ctaLabel: 'Upgrade now',
  })),
  {
    key: 'trial_expired_day_0',
    kind: 'trial_expired',
    daysAfterTrialExpiry: 0,
    trialOnly: true,
    transactional: true,
    title: 'Your trial has ended',
    paragraphs: ['Upgrade now to restore access. Your data is safe for a limited time.'],
    ctaPath: '/upgrade',
    ctaLabel: 'Upgrade now',
  },
  {
    key: 'trial_expired_3d',
    kind: 'trial_expired',
    daysAfterTrialExpiry: 3,
    marketing: true,
    title: 'Come back to SoftdigitIMS',
    paragraphs: ['Your trial ended a few days ago. Upgrade to pick up where you left off.'],
    ctaPath: '/upgrade',
    ctaLabel: 'View plans',
  },
  {
    key: 'trial_expired_7d',
    kind: 'trial_expired',
    daysAfterTrialExpiry: 7,
    marketing: true,
    title: 'Your data is waiting',
    paragraphs: ['Choose a plan and restore full access to your workspace.'],
    ctaPath: '/upgrade',
    ctaLabel: 'Upgrade',
  },
  {
    key: 'trial_expired_14d',
    kind: 'trial_expired',
    daysAfterTrialExpiry: 14,
    marketing: true,
    title: 'Last chance to recover your workspace',
    paragraphs: ['Renew before data retention limits apply. We would love to have you back.'],
    ctaPath: '/upgrade',
    ctaLabel: 'Upgrade now',
  },
];

export const LIFECYCLE_CAMPAIGN_MAP = new Map(LIFECYCLE_CAMPAIGNS.map((c) => [c.key, c]));

/** Days after a failed payment on which an unpaid order gets a reminder (the campaigns above carry the same days). */
export const PAYMENT_FOLLOW_UP_DAYS = [1, 3, 7] as const;

/**
 * Billing mail about the plan itself (renewal, plan ended, a failed payment) is copied to the workspace's billing
 * contact when it has one, so an accounts desk sees it as well as the owner.
 */
export function isBillingCampaign(campaign: Pick<LifecycleCampaignDefinition, 'kind' | 'transactional'>): boolean {
  return (
    !!campaign.transactional &&
    (campaign.kind === 'renewal' || campaign.kind === 'paid_ended' || campaign.kind === 'dunning' || campaign.kind === 'payment_followup' || campaign.kind === 'pricing_notice')
  );
}

export const RENEWAL_OFFSETS = {
  MONTHLY: [3, 1, 0],
  YEARLY: [7, 3, 1, 0],
} as const;

export const DUNNING_OFFSETS_DAYS = [0, 1, 3, 7, 14] as const;

export const DUNNING_CAMPAIGN_KEYS = [
  'dunning_immediate',
  'dunning_1d',
  'dunning_3d',
  'dunning_7d',
  'dunning_14d',
] as const;
