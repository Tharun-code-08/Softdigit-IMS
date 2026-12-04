import type { NoticeEmail } from './design/notice';

/**
 * Changing the sign-in email (email plan slice 4b): a code to the current address proves the
 * person still controls it, then a link to the new address proves that one. Security kind:
 * always sent, never copied to the platform BCC.
 */
export function emailChangeCodeEmail(input: { name: string | null; code: string; newEmail: string; expiresMinutes: number }): NoticeEmail {
  return {
    kind: 'security',
    subject: 'Your code to change your sign-in email – SoftdigitIMS',
    title: 'Confirm it’s you',
    preheader: `Use this code to move your account to ${input.newEmail}.`,
    greetingName: input.name,
    paragraphs: [`You asked to change the email address you sign in with to ${input.newEmail}. Enter this code in SoftdigitIMS to continue.`],
    code: { value: input.code, expiresMinutes: input.expiresMinutes },
    callout: {
      text: "If you didn't ask for this, don't share the code and reset your password: someone may be signed in to your account.",
      tone: 'warning',
    },
  };
}

export function emailChangeLinkEmail(input: { name: string | null; url: string; oldEmail: string; expiresMinutes: number }): NoticeEmail {
  const hours = input.expiresMinutes >= 60 && input.expiresMinutes % 60 === 0 ? `${input.expiresMinutes / 60} hour${input.expiresMinutes === 60 ? '' : 's'}` : `${input.expiresMinutes} minutes`;
  return {
    kind: 'security',
    subject: 'Confirm your new sign-in email – SoftdigitIMS',
    title: 'Confirm your new email address',
    preheader: 'One click to finish moving your SoftdigitIMS account to this address.',
    greetingName: input.name,
    paragraphs: [
      `Confirm this address to finish moving your SoftdigitIMS account here from ${input.oldEmail}. After that you sign in with this address, and emails about your account come here.`,
      `The link works once, for ${hours}.`,
    ],
    button: { label: 'Confirm new email', url: input.url },
    note: "If you didn't ask for this, ignore this email: nothing changes unless the link is used.",
  };
}
