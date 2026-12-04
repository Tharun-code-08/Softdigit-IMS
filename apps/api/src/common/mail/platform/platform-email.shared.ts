import { emailButton, emailList, emailParagraph } from '../design/components';

/**
 * Body pieces for platform mail (trial, subscription and lifecycle emails). They are thin names for the
 * design-system components, so these emails look like every other SoftdigitIMS email. The footer, the
 * support address and the unsubscribe link come from the layout (`design/layout.ts`), not from the body.
 */

export type PlatformEmailCta = {
  label: string;
  url: string;
};

export function platformCtaButton(cta: PlatformEmailCta): string {
  return emailButton(cta);
}

export function platformBenefitsList(items: string[]): string {
  return emailList(items);
}

export function platformParagraph(text: string): string {
  return emailParagraph(text);
}
