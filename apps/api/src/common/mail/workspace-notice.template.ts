import type { NoticeEmail } from './design/notice';

/**
 * The words of the workspace notices (email plan slice 6): things that happen to a workspace that
 * its owners and administrators must hear about. Pure: WorkspaceNoticesService decides when to send
 * one and to whom; the preview list renders them with sample data. Always sent.
 */
export type WorkspaceNotice =
  /** Sending from the workspace's Softdigit address was paused (automatically or by the platform). */
  | { type: 'mail_paused'; companyName: string; address: string | null; reason: string }
  | { type: 'mail_resumed'; companyName: string; address: string | null }
  /** Softdigit support asked for time-limited access to the workspace. */
  | { type: 'support_requested'; companyName: string; operatorName: string; purpose: string; justification: string; startsAt: string; expiresAt: string }
  | { type: 'support_approved'; companyName: string; operatorName: string; approvedBy: string; startsAt: string; expiresAt: string }
  /** Access ended early: revoked by someone in the workspace, or ended by support. */
  | { type: 'support_ended'; companyName: string; operatorName: string; endedBy: string; byWorkspace: boolean }
  /** Someone set or changed the mail server a sender address uses. */
  | { type: 'smtp_sender_changed'; companyName: string; senderEmail: string; host: string; changedBy: string; at: string };

export function describeWorkspaceNotice(notice: WorkspaceNotice, origin: string): NoticeEmail {
  const base = { kind: 'account' as const, subtitle: notice.companyName, greetingName: null };
  const emailSettings = { label: 'Open email settings', url: `${origin}/settings?tab=customization` };
  const supportAccess = { label: 'Review support access', url: `${origin}/settings/support-access` };

  switch (notice.type) {
    case 'mail_paused':
      return {
        ...base,
        subject: `Sending from your workspace address is paused – SoftdigitIMS`,
        title: 'Workspace email paused',
        preheader: `Emails from ${notice.address ?? 'your workspace address'} are paused until the cause is fixed.`,
        paragraphs: [
          `We paused sending from ${notice.address ?? "your workspace's Softdigit address"} so that it does not hurt delivery for you and everyone else.`,
          'Until it is resumed, invoices, quotations and other documents you email go from your own mail server if one is set up; otherwise they are not sent.',
        ],
        details: [
          ['Workspace', notice.companyName],
          ['Address', notice.address],
          ['Reason', notice.reason],
        ],
        list: [
          'Check the customer and supplier email addresses you send to; remove the ones that bounce.',
          'Only email people who expect to hear from you.',
          'Reply to this email when it is fixed and we will review and resume the address.',
        ],
        button: emailSettings,
      };
    case 'mail_resumed':
      return {
        ...base,
        subject: `Your workspace address can send again – SoftdigitIMS`,
        title: 'Workspace email resumed',
        preheader: `Emails from ${notice.address ?? 'your workspace address'} are being sent again.`,
        paragraphs: [
          `Sending from ${notice.address ?? "your workspace's Softdigit address"} is back on. Documents you email go from it again.`,
          'Its delivery counts start afresh. If many emails bounce or are marked as spam again, it will be paused again.',
        ],
        details: [
          ['Workspace', notice.companyName],
          ['Address', notice.address],
        ],
        button: emailSettings,
      };
    case 'support_requested':
      return {
        ...base,
        subject: `Softdigit support asks for access to ${notice.companyName}`,
        title: 'Support access requested',
        preheader: `${notice.operatorName} asks for time-limited access. Nothing happens until an administrator approves it.`,
        paragraphs: [
          `${notice.operatorName} from Softdigit support asks for time-limited access to ${notice.companyName}. Support cannot see anything until an administrator approves the request, and access ends by itself at the end of the window.`,
        ],
        details: [
          ['Purpose', notice.purpose],
          ['Reason given', notice.justification],
          ['From', notice.startsAt],
          ['Until', notice.expiresAt],
        ],
        button: supportAccess,
        callout: { text: 'If you did not expect this, do not approve it. Reply to this email and tell us.', tone: 'warning' },
      };
    case 'support_approved':
      return {
        ...base,
        subject: `Support access to ${notice.companyName} approved`,
        title: 'Support access approved',
        preheader: `${notice.approvedBy} approved access for ${notice.operatorName} until ${notice.expiresAt}.`,
        paragraphs: [
          `${notice.approvedBy} approved time-limited access for ${notice.operatorName} from Softdigit support. Everything support does in the workspace is recorded in the support access history.`,
        ],
        details: [
          ['Support person', notice.operatorName],
          ['Approved by', notice.approvedBy],
          ['From', notice.startsAt],
          ['Until', notice.expiresAt],
        ],
        button: supportAccess,
        note: 'You can end the access early from the support access page.',
      };
    case 'support_ended':
      return {
        ...base,
        subject: `Support access to ${notice.companyName} has ended`,
        title: 'Support access ended',
        preheader: notice.byWorkspace ? `${notice.endedBy} ended support access.` : `${notice.operatorName} finished and ended the access.`,
        paragraphs: [
          notice.byWorkspace
            ? `${notice.endedBy} ended the access that ${notice.operatorName} from Softdigit support had to ${notice.companyName}.`
            : `${notice.operatorName} from Softdigit support finished and ended their access to ${notice.companyName}.`,
          'Support can no longer see the workspace. What they did is in the support access history.',
        ],
        button: supportAccess,
      };
    case 'smtp_sender_changed':
      return {
        ...base,
        subject: `Mail server changed for ${notice.senderEmail} – SoftdigitIMS`,
        title: 'Sending mail server changed',
        preheader: `${notice.changedBy} changed the mail server used to send from ${notice.senderEmail}.`,
        paragraphs: [
          `${notice.changedBy} set the mail server that ${notice.companyName} uses to send email from ${notice.senderEmail}. Documents emailed from this address now go through it.`,
        ],
        details: [
          ['Sender address', notice.senderEmail],
          ['Mail server', notice.host],
          ['Changed by', notice.changedBy],
          ['When', notice.at],
        ],
        button: emailSettings,
        callout: {
          text: 'If you did not expect this change, sign in, check the sender settings and change your password.',
          tone: 'warning',
        },
      };
  }
}
