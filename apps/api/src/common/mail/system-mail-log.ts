import { Logger } from '@nestjs/common';
import type { SystemEmailStatus } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { TenantContext } from '../tenant/tenant-context';
import { describeMailFailure } from './mail-failure';
import type { EmailDeliveryResult } from './mail.service';

const logger = new Logger('SystemMailLog');

/** Longest body kept, so one huge mail cannot fill the log. */
const MAX_BODY_CHARS = 200_000;

/**
 * A subject for the log that cannot give a code away: runs of four or more digits (a sign-in code,
 * an amount, an invoice number) are hidden. The mail itself is not changed.
 */
export function maskSubject(subject: string): string {
  return subject.replace(/\d{4,}/g, '••••').slice(0, 300);
}

export type SystemMailLogEntry = {
  /** platform (to a person), internal (to the operators), notice (about a workspace) or business (a workspace's own mail on the platform address). */
  kind: string;
  to: string;
  subject: string;
  html: string;
  /** Codes, reset links and security notices: logged without their body and with a masked subject. */
  sensitive: boolean;
  companyId?: string | null;
  /** What the mail is (mail-policy.ts). */
  template?: string;
  /** Who it was from when the send failed; a sent mail's `delivery` says it itself. */
  envelope?: { fromEmail?: string; fromName?: string; replyTo?: string };
  status: SystemEmailStatus;
  delivery?: EmailDeliveryResult;
  error?: unknown;
  attempts?: number;
};

/**
 * Writes one row per system email, once it is known how it went. A failed write is logged and
 * ignored: the log must never stop a code or a notice from being sent.
 */
export async function recordSystemMessage(prisma: PrismaService | null, entry: SystemMailLogEntry): Promise<void> {
  if (!prisma) return;
  try {
    const failure = entry.error === undefined ? null : describeMailFailure(entry.error);
    await TenantContext.runWithSystemAccess(() =>
      prisma.systemEmailMessage.create({
        data: {
          kind: entry.kind,
          recipient: entry.to.trim().toLowerCase().slice(0, 320),
          subject: entry.sensitive ? maskSubject(entry.subject) : entry.subject.slice(0, 300),
          sensitive: entry.sensitive,
          bodyHtml: entry.sensitive ? null : entry.html.slice(0, MAX_BODY_CHARS),
          companyId: entry.companyId ?? null,
          template: entry.template ?? null,
          fromEmail: entry.delivery?.from ?? entry.envelope?.fromEmail ?? null,
          fromName: (entry.delivery?.fromName ?? entry.envelope?.fromName)?.slice(0, 200) ?? null,
          replyTo: entry.delivery?.replyTo ?? entry.envelope?.replyTo ?? null,
          status: entry.status,
          attempts: entry.attempts ?? 1,
          lastError: failure ? failure.message.slice(0, 500) : null,
          failureCode: failure ? failure.code : null,
          messageId: entry.delivery?.messageId || null,
          providerMessageId: entry.delivery?.providerMessageId ?? null,
          sentAt: entry.status === 'SENT' ? new Date() : null,
        },
      }),
    );
  } catch (err) {
    logger.warn(`Could not log a system email to ${entry.sensitive ? 'a recipient' : entry.to}: ${(err as Error).message}`);
  }
}
