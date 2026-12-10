import {
  lifecycleEmailHtml,
  lifecycleEmailSubject,
  lifecycleEmailText,
  type LifecycleEmailContent,
} from '../../common/mail/platform/lifecycle-email.template';
import type { LifecycleCampaignDefinition } from './lifecycle-rules.constants';

/**
 * A lifecycle campaign as it is sent: its title and paragraphs with the {{placeholders}} filled in,
 * wrapped in the shared design. Pure, so the mail service and the preview list render the same words.
 */
export function renderLifecycleCampaign(
  campaign: LifecycleCampaignDefinition,
  args: {
    companyName: string;
    /** The button's link. */
    ctaUrl: string;
    /** Shown on mail people can switch off (product tips); transactional campaigns never carry one. */
    unsubscribeUrl?: string;
    context?: Record<string, string | number | undefined>;
  },
): { subject: string; text: string; html: string; content: LifecycleEmailContent } {
  const content: LifecycleEmailContent = {
    title: args.context?.title?.toString() ?? campaign.title,
    subtitle: campaign.subtitle,
    greeting: `Hi ${args.companyName},`,
    paragraphs: campaign.paragraphs.map((p) => p.replace(/\{\{(\w+)\}\}/g, (_, key: string) => String(args.context?.[key] ?? ''))),
    bullets: campaign.bullets,
    cta: campaign.ctaPath ? { label: campaign.ctaLabel ?? 'Open SoftdigitIMS', url: args.ctaUrl } : undefined,
    unsubscribeUrl: campaign.transactional ? undefined : args.unsubscribeUrl,
    transactional: campaign.transactional,
  };
  return {
    subject: lifecycleEmailSubject(content.title, args.companyName),
    text: lifecycleEmailText(content),
    html: lifecycleEmailHtml(content),
    content,
  };
}
