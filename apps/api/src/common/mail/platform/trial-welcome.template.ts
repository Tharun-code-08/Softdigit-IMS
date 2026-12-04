import { renderNoticeEmail, type NoticeEmail } from '../design/notice';

export type TrialWelcomeContext = {
  companyName: string;
  trialDays: number;
  trialEndsAt: string;
  loginUrl: string;
  upgradeUrl: string;
  /** No longer used: the trial welcome is a billing email, always sent (product tips carry the unsubscribe link). */
  unsubscribeUrl?: string;
};

/**
 * "Your trial has started": a billing email (always sent, no unsubscribe link). The tips that used
 * to be bundled with it go out as the trial's product-tip emails, which people can turn off.
 */
function trialWelcome(ctx: TrialWelcomeContext): NoticeEmail {
  return {
    kind: 'billing',
    subject: `Your ${ctx.trialDays}-day free trial has started – SoftdigitIMS`,
    title: 'Your free trial has started',
    subtitle: ctx.companyName,
    preheader: `You have ${ctx.trialDays} days of full SoftdigitIMS access${ctx.trialEndsAt ? `, until ${ctx.trialEndsAt}` : ''}.`,
    greetingName: ctx.companyName,
    salutation: 'Hi',
    paragraphs: [`Your ${ctx.companyName} workspace is ready, with full access to SoftdigitIMS for ${ctx.trialDays} days.`],
    details: [
      ['Plan', 'Free trial'],
      ['Trial ends', ctx.trialEndsAt || null],
    ],
    list: [
      'Set up products and track stock across warehouses',
      'Create purchase orders and receive goods',
      'Run sales orders and issue invoices',
      'Invite your team and explore reports',
    ],
    button: { label: 'Start using SoftdigitIMS', url: ctx.loginUrl },
    note: 'To keep using SoftdigitIMS after the trial, choose a plan any time from Upgrade in the app. We will remind you before the trial ends.',
  };
}

export function trialWelcomeSubject(ctx: TrialWelcomeContext): string {
  return renderNoticeEmail(trialWelcome(ctx)).subject;
}

export function trialWelcomeText(ctx: TrialWelcomeContext): string {
  return renderNoticeEmail(trialWelcome(ctx)).text;
}

export function trialWelcomeHtml(ctx: TrialWelcomeContext): string {
  return renderNoticeEmail(trialWelcome(ctx)).html;
}
