import {
  emailButton,
  emailCallout,
  emailCode,
  emailDetails,
  emailGreeting,
  emailLinkFallback,
  emailList,
  emailMultiline,
  emailParagraph,
} from './components';
import { emailTextFooter, renderEmailLayout, type EmailKind } from './layout';

/**
 * One email described as plain parts, rendered to its subject, plain-text part and HTML part
 * together, so the two parts always say the same thing. Every value is plain text (escaped here).
 */
export type NoticeEmail = {
  kind: EmailKind;
  subject: string;
  title: string;
  subtitle?: string;
  preheader?: string;
  /** Name for "Hello <name>,"; null or empty gives "Hello,". Leave undefined for no greeting. */
  greetingName?: string | null;
  salutation?: 'Hello' | 'Dear' | 'Hi';
  paragraphs?: string[];
  details?: Array<[label: string, value: string | number | null | undefined]>;
  list?: string[];
  code?: { value: string; expiresMinutes?: number };
  button?: { label: string; url: string; fallbackLink?: boolean };
  /** Free text typed by a person (kept line breaks), shown after the details. */
  note?: string | null;
  callout?: { text: string; tone?: 'info' | 'warning' };
  /** Lines after everything else ("Thank you,", the business name). */
  closing?: string[];
  workspaceName?: string;
  unsubscribeUrl?: string;
};

export type RenderedEmail = { subject: string; text: string; html: string };

export function renderNoticeEmail(n: NoticeEmail): RenderedEmail {
  const html: string[] = [];
  const text: string[] = [];
  const salutation = n.salutation ?? 'Hello';

  if (n.greetingName !== undefined) {
    html.push(emailGreeting(n.greetingName, salutation));
    const who = n.greetingName?.trim();
    text.push(who ? `${salutation} ${who},` : `${salutation},`, '');
  }
  for (const paragraph of n.paragraphs ?? []) {
    html.push(emailParagraph(paragraph));
    text.push(paragraph, '');
  }
  if (n.code) {
    html.push(emailCode(n.code.value, n.code.expiresMinutes));
    text.push(`Your code: ${n.code.value}`);
    if (n.code.expiresMinutes) text.push(`It expires in ${n.code.expiresMinutes} minutes and works once.`);
    text.push('Never share this code with anyone. SoftdigitIMS staff will never ask for it.', '');
  }
  const details = (n.details ?? []).filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '');
  if (details.length) {
    html.push(emailDetails(details));
    text.push(...details.map(([label, value]) => `${label}: ${value}`), '');
  }
  if (n.list?.length) {
    html.push(emailList(n.list));
    text.push(...n.list.map((item) => `- ${item}`), '');
  }
  if (n.note?.trim()) {
    html.push(emailMultiline(n.note.trim()));
    text.push(n.note.trim(), '');
  }
  if (n.button) {
    html.push(emailButton({ label: n.button.label, url: n.button.url }));
    if (n.button.fallbackLink !== false) html.push(emailLinkFallback(n.button.url));
    text.push(`${n.button.label}: ${n.button.url}`, '');
  }
  if (n.callout) {
    html.push(emailCallout(n.callout.text, n.callout.tone ?? 'info'));
    text.push(n.callout.text, '');
  }
  if (n.closing?.length) {
    html.push(emailParagraph(n.closing.join('\n')).replace(/\n/g, '<br />'));
    text.push(...n.closing);
  }

  while (text.length && text[text.length - 1] === '') text.pop();
  text.push(emailTextFooter({ kind: n.kind, workspaceName: n.workspaceName, unsubscribeUrl: n.unsubscribeUrl }));

  return {
    subject: n.subject,
    text: text.join('\n'),
    html: renderEmailLayout({
      kind: n.kind,
      title: n.title,
      subtitle: n.subtitle,
      preheader: n.preheader,
      workspaceName: n.workspaceName,
      unsubscribeUrl: n.unsubscribeUrl,
      bodyHtml: html.join(''),
    }),
  };
}
