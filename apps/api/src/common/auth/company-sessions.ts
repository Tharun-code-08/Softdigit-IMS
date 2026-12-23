import type { Prisma } from '@prisma/client';
import type { SessionClient } from './app-session';

/**
 * Ends the person's sessions working in this company (and company-less ones, when it is their last-used one). `app`: only
 * the sign-in of one phone app on one phone.
 */
export async function endSessionsIn(
  tx: Prisma.TransactionClient, userId: string, companyId: string, lastUsedHere: boolean, app?: { client: SessionClient; deviceId: string },
): Promise<void> {
  await tx.session.updateMany({
    where: { ...app, userId, revokedAt: null, OR: [{ activeCompanyId: companyId }, ...(lastUsedHere ? [{ activeCompanyId: null }] : [])] },
    data: { revokedAt: new Date() },
  });
}

/**
 * Ends sessions opened with a code HR showed (sign-in method `hr_code`). Whoever showed the code could hold one, so none
 * may last when the login gets a paid role or another company. Other sessions renew their access token and go on.
 */
export async function endHrCodeSessions(tx: Prisma.TransactionClient, userId: string): Promise<void> {
  const now = new Date();
  const ended = await tx.session.updateMany({ where: { userId, authMethod: 'hr_code', revokedAt: null }, data: { revokedAt: now } });
  if (ended.count) await tx.user.update({ where: { id: userId }, data: { sessionsRevokedAt: now } });
}
