import type { NoticeEmail } from './design/notice';

/**
 * The words of the account emails: welcome, joining a workspace, an invitation accepted, a role
 * changed, access paused, restored or removed. Pure: AccountEmailsService decides when to send
 * one; the preview list renders them with sample data. Always sent (people cannot turn these off).
 */
export type AccountEmail =
  /** Someone made their own account (Google on the website, or the phone app). */
  | { type: 'welcome'; name: string | null; method: 'google' | 'phone' }
  /** A new or existing account joined a workspace from an invitation. */
  | { type: 'joined_workspace'; name: string | null; companyName: string; roleName: string | null; inviterName: string | null; newAccount: boolean }
  /** An administrator created the account and set its password. */
  | { type: 'account_created_by_admin'; name: string | null; email: string; companyName: string; adminName: string | null; roleName: string | null }
  /** To the person who sent the invitation. */
  | { type: 'invitation_accepted'; name: string | null; memberName: string; memberEmail: string; companyName: string; roleName: string | null }
  | { type: 'role_changed'; name: string | null; companyName: string; oldRole: string | null; newRole: string; changedBy: string | null }
  | { type: 'access_paused'; name: string | null; companyName: string; changedBy: string | null }
  | { type: 'access_restored'; name: string | null; companyName: string; changedBy: string | null }
  | { type: 'removed_from_workspace'; name: string | null; companyName: string; changedBy: string | null };

/** "INVENTORY_MANAGER" → "Inventory manager". */
export function roleLabel(role: string | null | undefined): string | null {
  if (!role) return null;
  if (role === 'HR') return role;
  const words = role.toLowerCase().replace(/_/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : null;
}

export function describeAccountEmail(email: AccountEmail, origin: string): NoticeEmail {
  const signIn = { label: 'Sign in to SoftdigitIMS', url: `${origin}/login` };
  const base = { kind: 'account' as const, greetingName: email.name };

  switch (email.type) {
    case 'welcome':
      return {
        ...base,
        subject: 'Welcome to SoftdigitIMS',
        title: 'Welcome to SoftdigitIMS',
        preheader: 'Your account is ready. Here is how to sign in and what to do next.',
        paragraphs: [
          'Your SoftdigitIMS account is ready. SoftdigitIMS keeps your stock, purchases, sales and accounts in one place, on the web, the desktop app and your phone.',
          email.method === 'google'
            ? 'You sign in with your Google account. To also sign in with a password, use "Forgot password" on the sign-in page to set one.'
            : 'You sign in on the phone app with your mobile number. To use the website or desktop app with a password, use "Forgot password" on the sign-in page to set one.',
        ],
        list: ['Choose a plan or start your free trial', 'Add your products and opening stock', 'Invite your team'],
        button: { label: 'Continue setting up', url: `${origin}/login` },
        note: 'Questions? Reply to this email or write to office@softdigitconsulting.com.',
      };
    case 'joined_workspace':
      return {
        ...base,
        subject: `You've joined ${email.companyName} on SoftdigitIMS`,
        title: `Welcome to ${email.companyName}`,
        preheader: `You are now a member of ${email.companyName} on SoftdigitIMS.`,
        paragraphs: [
          email.inviterName
            ? `${email.inviterName} invited you, and you are now a member of ${email.companyName} on SoftdigitIMS.`
            : `You are now a member of ${email.companyName} on SoftdigitIMS.`,
          email.newAccount
            ? 'Sign in with this email address on the website, the desktop app or the phone app.'
            : 'It now appears in the workspace switcher next to your other workspaces.',
        ],
        details: [
          ['Workspace', email.companyName],
          ['Your role', roleLabel(email.roleName)],
        ],
        button: signIn,
      };
    case 'account_created_by_admin':
      return {
        ...base,
        subject: `An account was created for you at ${email.companyName} – SoftdigitIMS`,
        title: 'Your account is ready',
        preheader: `${email.adminName ?? 'Your administrator'} created a SoftdigitIMS account for you.`,
        paragraphs: [
          `${email.adminName ?? 'Your administrator'} created a SoftdigitIMS account for you at ${email.companyName}.`,
          'Ask them for the password they set, or use "Forgot password" on the sign-in page to choose your own.',
        ],
        details: [
          ['Sign-in email', email.email],
          ['Workspace', email.companyName],
          ['Your role', roleLabel(email.roleName)],
        ],
        button: signIn,
        callout: { text: "If you weren't expecting this, you can ignore this email or tell the business that added you.", tone: 'info' },
      };
    case 'invitation_accepted':
      return {
        ...base,
        subject: `${email.memberName} joined ${email.companyName} – SoftdigitIMS`,
        title: 'Invitation accepted',
        preheader: `${email.memberName} accepted your invitation to ${email.companyName}.`,
        paragraphs: [`${email.memberName} accepted your invitation and is now a member of ${email.companyName}.`],
        details: [
          ['Name', email.memberName],
          ['Email', email.memberEmail],
          ['Role', roleLabel(email.roleName)],
        ],
        button: { label: 'Open team settings', url: `${origin}/settings?tab=users` },
      };
    case 'role_changed':
      return {
        ...base,
        subject: `Your role at ${email.companyName} changed – SoftdigitIMS`,
        title: 'Your role changed',
        preheader: `You are now ${roleLabel(email.newRole)} at ${email.companyName}.`,
        paragraphs: [
          `${email.changedBy ?? 'An administrator'} changed your role at ${email.companyName}. What you can see and do there changes with it the next time you open the app.`,
        ],
        details: [
          ['Workspace', email.companyName],
          ['Previous role', roleLabel(email.oldRole)],
          ['New role', roleLabel(email.newRole)],
        ],
        note: 'If you think this is a mistake, ask your administrator.',
      };
    case 'access_paused':
      return {
        ...base,
        subject: `Your access to ${email.companyName} was paused – SoftdigitIMS`,
        title: 'Access paused',
        preheader: `You can no longer open ${email.companyName} until an administrator turns your access back on.`,
        paragraphs: [
          `${email.changedBy ?? 'An administrator'} paused your access to ${email.companyName}. You were signed out of it and cannot open it until your access is turned back on.`,
          'Your account and any other workspaces you belong to are not affected.',
        ],
        note: 'If you think this is a mistake, ask your administrator.',
      };
    case 'access_restored':
      return {
        ...base,
        subject: `Your access to ${email.companyName} is back – SoftdigitIMS`,
        title: 'Access restored',
        preheader: `You can open ${email.companyName} again.`,
        paragraphs: [`${email.changedBy ?? 'An administrator'} turned your access to ${email.companyName} back on. You can sign in and open it again.`],
        button: signIn,
      };
    case 'removed_from_workspace':
      return {
        ...base,
        subject: `You were removed from ${email.companyName} – SoftdigitIMS`,
        title: 'Removed from a workspace',
        preheader: `You are no longer a member of ${email.companyName}.`,
        paragraphs: [
          `${email.changedBy ?? 'An administrator'} removed you from ${email.companyName}. You were signed out of it.`,
          'Your SoftdigitIMS account itself is not deleted: you can still sign in to any other workspace you belong to.',
        ],
        note: 'If you think this is a mistake, contact the business directly.',
      };
  }
}
