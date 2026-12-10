import { emailButton, emailParagraph } from '../design/components';
import { emailTextFooter, renderEmailLayout } from '../design/layout';
import type { RenderedEmail } from '../design/notice';

/**
 * A news-and-offers email written in the Control Center (mail plan 3.1): a heading, a few paragraphs,
 * an optional button and a closing line. Plain text only: the layout escapes every value, so an
 * admin cannot add markup, and a campaign looks like every other SoftdigitIMS email.
 */
export type CampaignContent = {
  heading: string;
  paragraphs: string[];
  button?: { label: string; url: string };
  closing?: string;
};

export const CAMPAIGN_LIMITS = {
  subject: 200,
  preheader: 200,
  heading: 120,
  paragraphs: 8,
  paragraph: 1500,
  buttonLabel: 40,
  buttonUrl: 500,
  closing: 200,
} as const;

export type CampaignEmailInput = {
  subject: string;
  preheader?: string | null;
  content: CampaignContent;
  /** The person's own unsubscribe page, signed for them (a placeholder in a preview). */
  unsubscribeUrl: string;
  /** The sender's postal address, which commercial email must show. */
  postalAddress: string;
};

/** Only a secure link is put behind the button. */
function secureUrl(url: string | undefined): string | null {
  const value = url?.trim();
  return value && /^https:\/\//i.test(value) ? value : null;
}

export function renderCampaignEmail(input: CampaignEmailInput): RenderedEmail {
  const { content } = input;
  const buttonUrl = content.button ? secureUrl(content.button.url) : null;
  const button = content.button && buttonUrl ? { label: content.button.label, url: buttonUrl } : null;

  const html = [
    ...content.paragraphs.map((paragraph) => emailParagraph(paragraph)),
    button ? emailButton(button) : '',
    content.closing?.trim() ? emailParagraph(content.closing.trim()) : '',
  ].join('');

  const text = [
    content.heading,
    '',
    ...content.paragraphs.flatMap((paragraph) => [paragraph, '']),
    ...(button ? [`${button.label}: ${button.url}`, ''] : []),
    ...(content.closing?.trim() ? [content.closing.trim()] : []),
  ];
  while (text.length && text[text.length - 1] === '') text.pop();
  text.push(emailTextFooter({ kind: 'marketing', unsubscribeUrl: input.unsubscribeUrl }), input.postalAddress);

  return {
    subject: input.subject,
    text: text.join('\n'),
    html: renderEmailLayout({
      kind: 'marketing',
      title: content.heading,
      preheader: input.preheader ?? undefined,
      unsubscribeUrl: input.unsubscribeUrl,
      footerNote: input.postalAddress,
      bodyHtml: html,
    }),
  };
}
