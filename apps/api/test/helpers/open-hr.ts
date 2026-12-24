import type { PrismaService } from '../../src/prisma/prisma.service';

/** A login proven to be the person's own, two-step on, and HR opened with a code just now in every sign-in of this person: for tests about something else. */
export async function openHr(prisma: PrismaService, userId: string): Promise<void> {
  const now = new Date();
  const { email } = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } });
  await prisma.user.update({ where: { id: userId }, data: { mfaEnabled: true, mfaOwnSince: now, loginProvenAt: now, loginProvenFor: email } });
  await prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { hrUsedAt: now, hrCodeAt: now } });
}
