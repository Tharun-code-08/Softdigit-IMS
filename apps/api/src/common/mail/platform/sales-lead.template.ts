import { renderNoticeEmail, type NoticeEmail } from '../design/notice';

export type LeadAcknowledgementContext = {
  name: string;
  businessName: string;
  /** What they asked for, in a few words ("a demo", "Enterprise pricing"). */
  topic: string;
};

/** The reply a person gets right after the Talk-to-us form: we have it, and what happens next. */
export function leadAcknowledgementEmail(ctx: LeadAcknowledgementContext): NoticeEmail {
  return {
    kind: 'account',
    subject: 'We have your request: SoftdigitIMS',
    title: 'Thanks, we have your request',
    preheader: 'Our team will call you within one working day.',
    greetingName: ctx.name,
    paragraphs: [
      `Thank you for asking about ${ctx.topic} for ${ctx.businessName}.`,
      'Someone from our team will contact you within one working day (Monday to Saturday, 10 am to 7 pm India time) to understand your business and answer your questions.',
      'If you need us sooner, just reply to this email.',
    ],
    closing: ['Thank you,', 'The SoftdigitIMS team'],
  };
}

export const renderLeadAcknowledgement = (ctx: LeadAcknowledgementContext) => renderNoticeEmail(leadAcknowledgementEmail(ctx));
