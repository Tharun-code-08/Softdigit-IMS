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
  | { type: 'smtp_sender_changed'; companyName: string; senderEmail: string; host: string; changedBy: string; at: string }
  /** A Softdigit administrator suspended or reactivated the workspace. The reason they gave stays internal. */
  | { type: 'account_suspended'; companyName: string; at: string }
  | { type: 'account_reactivated'; companyName: string }
  /** A Softdigit administrator changed the plan; `until` is when the paid or complimentary period ends. */
  | { type: 'plan_changed'; companyName: string; planName: string; billingCycle: string | null; until: string | null; complimentary: boolean }
  | { type: 'trial_extended'; companyName: string; days: number; trialEndsOn: string }
  /** Release 13: a Softdigit administrator changed (or removed) the workspace's Enterprise terms. */
  | { type: 'enterprise_terms_changed'; companyName: string; removed: boolean; terms: [string, string | null][] }
  /** Release 13: a Softdigit administrator ended or shortened the paid period. */
  | { type: 'paid_period_changed'; companyName: string; endsOn: string; endedNow: boolean }
  /** A backup, manual or scheduled, failed on its last attempt. Nothing about the cause is in the mail. */
  | { type: 'backup_failed'; companyName: string; scheduled: boolean; at: string };

/** The notices that are about the plan and its billing, so the workspace's billing contact gets them too. */
export const BILLING_NOTICE_TYPES: ReadonlySet<WorkspaceNotice['type']> = new Set(['account_suspended', 'account_reactivated', 'plan_changed', 'trial_extended', 'enterprise_terms_changed', 'paid_period_changed']);

export function describeWorkspaceNotice(notice: WorkspaceNotice, origin: string): NoticeEmail {
  const base = { kind: 'account' as const, subtitle: notice.companyName, greetingName: null };
  const emailSettings = { label: 'Open email settings', url: `${origin}/settings?tab=customization` };
  const supportAccess = { label: 'Review support access', url: `${origin}/settings/support-access` };
  const billing = { ...base, kind: 'billing' as const };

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
    case 'account_suspended':
      return {
        ...billing,
        subject: `Your SoftdigitIMS workspace has been suspended`,
        title: 'Workspace suspended',
        preheader: `${notice.companyName} is suspended. Your data is kept.`,
        paragraphs: [
          `Softdigit has suspended ${notice.companyName}. People in the workspace cannot sign in until it is reactivated. Your data is kept.`,
          'If you did not expect this, reply to this email and we will look into it with you.',
        ],
        details: [
          ['Workspace', notice.companyName],
          ['Suspended', notice.at],
        ],
      };
    case 'account_reactivated':
      return {
        ...billing,
        subject: `Your SoftdigitIMS workspace is active again`,
        title: 'Workspace reactivated',
        preheader: `${notice.companyName} is active again. Everyone can sign in.`,
        paragraphs: [`${notice.companyName} has been reactivated. Everyone can sign in again and carry on where they left off.`],
        button: { label: 'Open SoftdigitIMS', url: `${origin}/login` },
      };
    case 'plan_changed':
      return {
        ...billing,
        subject: `Your SoftdigitIMS plan is now ${notice.planName}`,
        title: 'Plan changed',
        preheader: `${notice.companyName} is now on the ${notice.planName} plan.`,
        paragraphs: [
          `Softdigit changed the plan of ${notice.companyName} to ${notice.planName}${notice.billingCycle ? ` (${notice.billingCycle.toLowerCase()})` : ''}.`,
          notice.complimentary
            ? 'This period is complimentary: you are not charged for it. Choose a plan before it ends to keep going.'
            : 'The change is in effect now.',
        ],
        details: [
          ['Workspace', notice.companyName],
          ['Plan', notice.planName],
          ['Billing', notice.billingCycle],
          [notice.complimentary ? 'Complimentary until' : 'Runs until', notice.until],
        ],
        button: { label: 'Open billing', url: `${origin}/upgrade` },
      };
    case 'trial_extended':
      return {
        ...billing,
        subject: `Your SoftdigitIMS trial has been extended`,
        title: 'Trial extended',
        preheader: `The trial of ${notice.companyName} now runs until ${notice.trialEndsOn}.`,
        paragraphs: [
          `Softdigit extended the trial of ${notice.companyName} by ${notice.days} day${notice.days === 1 ? '' : 's'}. It now runs until ${notice.trialEndsOn}.`,
          'Choose a plan any time before then to keep your data and carry on without a break.',
        ],
        button: { label: 'Choose a plan', url: `${origin}/upgrade` },
      };
    case 'enterprise_terms_changed':
      return {
        ...billing,
        subject: notice.removed ? 'Your SoftdigitIMS Enterprise terms have ended' : 'Your SoftdigitIMS Enterprise terms have changed',
        title: notice.removed ? 'Enterprise terms ended' : 'Enterprise terms changed',
        preheader: notice.removed ? `${notice.companyName} is back on its plan's own limits and price.` : `New terms for ${notice.companyName} are in effect.`,
        paragraphs: notice.removed
          ? [`Softdigit ended the Enterprise terms of ${notice.companyName}. The workspace now uses its plan's own limits and price.`, 'If you did not expect this, reply to this email and we will look into it with you.']
          : [`Softdigit changed the Enterprise terms of ${notice.companyName}. They are in effect now.`, 'If you did not expect this, reply to this email and we will look into it with you.'],
        details: [['Workspace', notice.companyName], ...notice.terms],
        button: { label: 'Open billing', url: `${origin}/upgrade` },
      };
    case 'paid_period_changed':
      return {
        ...billing,
        subject: notice.endedNow ? 'Your SoftdigitIMS paid period has ended' : 'Your SoftdigitIMS paid period now ends sooner',
        title: notice.endedNow ? 'Paid period ended' : 'Paid period shortened',
        preheader: notice.endedNow ? `The paid period of ${notice.companyName} ended on ${notice.endsOn}.` : `The paid period of ${notice.companyName} now ends on ${notice.endsOn}.`,
        paragraphs: [
          notice.endedNow
            ? `Softdigit ended the paid period of ${notice.companyName} on ${notice.endsOn}. Your data is kept; choose a plan to carry on.`
            : `Softdigit changed the end of the paid period of ${notice.companyName} to ${notice.endsOn}.`,
          'Any refund that goes with this is sent separately, with its credit note. If you did not expect this, reply to this email.',
        ],
        details: [
          ['Workspace', notice.companyName],
          [notice.endedNow ? 'Ended' : 'Now ends', notice.endsOn],
        ],
        button: { label: 'Open billing', url: `${origin}/upgrade` },
      };
    case 'backup_failed':
      return {
        ...base,
        subject: `Your workspace backup did not complete – SoftdigitIMS`,
        title: 'Backup failed',
        preheader: `The ${notice.scheduled ? 'scheduled' : 'manual'} backup of ${notice.companyName} did not complete.`,
        paragraphs: [
          `The ${notice.scheduled ? 'scheduled' : 'manual'} backup of ${notice.companyName} could not be completed after several tries. Nothing in your workspace was changed.`,
          'Open the backup page to see the reason and start a new backup. Until one succeeds, your last good backup is the newest copy.',
        ],
        details: [
          ['Workspace', notice.companyName],
          ['Type', notice.scheduled ? 'Scheduled' : 'Manual'],
          ['When', notice.at],
        ],
        button: { label: 'Open backups', url: `${origin}/settings?tab=backups` },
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
