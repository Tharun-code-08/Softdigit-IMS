import { LIFECYCLE_CAMPAIGNS, type LifecycleCampaignDefinition } from '../subscription-lifecycle/lifecycle-rules.constants';

export type AutomatedEmail = {
  key: string;
  title: string;
  audience: 'Trial workspaces' | 'Paid workspaces' | 'All workspaces';
  /** When it goes out, in words. */
  when: string;
  /** Product tips honour the person's own choice; the rest are billing or account mail that always goes. */
  kind: 'Product tip' | 'Billing or account';
};

function when(c: LifecycleCampaignDefinition): string {
  if (c.monthlyOnFirst) return 'On the 1st of every month';
  if (c.daysBeforeExpiry !== undefined) return `${c.daysBeforeExpiry} day${c.daysBeforeExpiry === 1 ? '' : 's'} before the ${c.trialOnly ? 'trial' : 'plan'} ends`;
  if (c.daysAfterTrialExpiry !== undefined) return `${c.daysAfterTrialExpiry} day${c.daysAfterTrialExpiry === 1 ? '' : 's'} after the trial ended`;
  if (c.daysAfterExpiry !== undefined) return `${c.daysAfterExpiry} day${c.daysAfterExpiry === 1 ? '' : 's'} after the plan ended`;
  if (c.daysAfterFailure !== undefined) return `${c.daysAfterFailure} day${c.daysAfterFailure === 1 ? '' : 's'} after a payment failed`;
  if (c.dayOffset !== undefined) return `Day ${c.dayOffset} ${c.trialOnly ? 'of the trial' : 'after upgrading'}`;
  return c.kind === 'welcome' ? 'When the workspace starts' : 'When its condition is met';
}

/** The emails the system sends by itself on a schedule, read from the same list that sends them. Nothing here can be edited. */
export function automatedEmails(): AutomatedEmail[] {
  return LIFECYCLE_CAMPAIGNS.map((c) => ({
    key: c.key,
    title: c.subtitle ? `${c.title}: ${c.subtitle}` : c.title,
    audience: c.trialOnly ? 'Trial workspaces' : c.paidOnly ? 'Paid workspaces' : 'All workspaces',
    when: when(c),
    kind: c.marketing ? 'Product tip' : 'Billing or account',
  }));
}
