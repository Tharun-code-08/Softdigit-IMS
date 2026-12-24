import type { PrismaService } from '../../src/prisma/prisma.service';

/** Two-step on, and HR opened with a code just now in every sign-in of this person: for tests about something else. */
export async function openHr(prisma: PrismaService, userId: string): Promise<void> {
  const now = new Date();
  await prisma.user.update({ where: { id: userId }, data: { mfaEnabled: true } });
  await prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { hrUsedAt: now, hrCodeAt: now } });
}
