import type { NoticeEmail } from './design/notice';

/** The link that proves the mailbox for a deletion asked for on the website. Nothing happens until its button is pressed. */
export function accountDeletionLinkEmail(input: { name: string | null; url: string; expiresMinutes: number }): NoticeEmail {
  return {
    kind: 'security',
    subject: 'Confirm your account deletion request – SoftdigitIMS',
    title: 'Delete your account',
    preheader: 'Open the link to confirm that you want your account deleted.',
    greetingName: input.name,
    paragraphs: [
      'Somebody, we hope you, asked to delete the SoftdigitIMS account with this email address. Open the link and confirm there.',
      `The link works once, for ${input.expiresMinutes} minutes.`,
    ],
    button: { label: 'Review and confirm', url: input.url },
    note: 'If you did not ask for this, ignore this email: nothing is deleted.',
  };
}

export type AccountDeletionStep = 'requested' | 'cancelled' | 'completed' | 'rejected';

const day = (date: Date) => date.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });

/** Tells the person what happened to their request. */
export function accountDeletionEmail(input: {
  step: AccountDeletionStep;
  name: string | null;
  /** Names of the workspaces that closed. */
  closed?: string[];
  dueAt?: Date;
  reason?: string;
}): NoticeEmail {
  const closed = input.closed?.length ? [`Closed now: ${input.closed.join(', ')}. Only SoftdigitIMS support can open a closed workspace again.`] : [];
  const by = input.dueAt ? ` by ${day(input.dueAt)}` : '';
  const words: Record<AccountDeletionStep, { title: string; paragraphs: string[] }> = {
    requested: { title: 'Your deletion request', paragraphs: [`We have your request to delete your SoftdigitIMS account. Your sign-in and personal details are erased${by}.`, ...closed] },
    cancelled: { title: 'Request cancelled', paragraphs: ['Your request to delete your SoftdigitIMS account is cancelled. Your account stays as it is.'] },
    completed: {
      title: 'Your account is deleted',
      paragraphs: ['Your SoftdigitIMS sign-in and personal details are erased. Business records stay with the business.'],
    },
    rejected: { title: 'We could not delete your account', paragraphs: ['Your request to delete your SoftdigitIMS account was closed without deleting it.', `Reason: ${input.reason ?? ''}`] },
  };
  return {
    kind: 'security',
    subject: `${words[input.step].title} – SoftdigitIMS`,
    title: words[input.step].title,
    greetingName: input.name,
    paragraphs: words[input.step].paragraphs,
    ...(input.step === 'requested' || input.step === 'cancelled'
      ? { callout: { text: 'If this was not you, change your password and write to SoftdigitIMS support.', tone: 'warning' as const } }
      : {}),
  };
}
