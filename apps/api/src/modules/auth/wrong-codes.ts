import { BadRequestException } from '@nestjs/common';
import { AuthChallengePurpose } from '@prisma/client';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { PrismaService } from '../../prisma/prisma.service';

/** So many wrong codes of one person within this time; then no code is taken until it is over. */
export const MAX_WRONG_CODES = 5;
export const WRONG_CODES_MS = 30 * 60_000;

/** `closed`: that was the last try, or there was none left. `until`: when codes are taken again. */
export type CodeCheck = { end: 'right' } | { end: 'wrong' } | { end: 'closed'; until: Date };

/**
 * Counts the wrong codes that a signed-in person types to confirm something. They add up for the person, on all their phones and
 * browsers, and a right one clears them. Too many close only what `kind` stands for, and only for a while: never the login, whose
 * own tries are counted elsewhere (MfaService).
 */
export class WrongCodes {
  constructor(
    private readonly prisma: PrismaService,
    private readonly kind: 'step-up-tries' | 'two-step-tries',
  ) {}

  /** `isRight` looks at the code. It throws for what is no wrong code: one that has ended meanwhile, or a fault of the server. */
  async check(userId: string, isRight: () => Promise<boolean>): Promise<CodeCheck> {
    // Counted before the code is looked at, so that guesses sent at the same moment do not get around the limit.
    const { tries, until } = await this.countTry(userId);
    if (tries > MAX_WRONG_CODES) return { end: 'closed', until };
    let right: boolean;
    try {
      right = await isRight();
    } catch (error) {
      await this.takeTryBack(userId);
      throw error;
    }
    if (right) {
      await this.forgetTries(userId);
      return { end: 'right' };
    }
    return tries === MAX_WRONG_CODES ? { end: 'closed', until } : { end: 'wrong' };
  }

  private system<T>(work: () => Promise<T>): Promise<T> {
    return TenantContext.runWithSystemAccess(work);
  }

  /** The row that counts. Challenges to sign have a hash in its place, so the two never meet. */
  private triesOf(userId: string) {
    return { userId, purpose: AuthChallengePurpose.STEP_UP, tokenHash: `${this.kind}:${userId}`, consumedAt: null };
  }

  /** How many tries were made, this one included: one more than the limit when there was none left. */
  private countTry(userId: string): Promise<{ tries: number; until: Date }> {
    return this.system(() =>
      this.prisma.$transaction(async (tx) => {
        // One at a time for each person: two requests with the last try take turns.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${this.kind}:${userId}`}::text))`;
        const open = await tx.authChallenge.findFirst({ where: { ...this.triesOf(userId), expiresAt: { gt: new Date() } }, select: { id: true, attemptCount: true, expiresAt: true } });
        if (!open) {
          const until = new Date(Date.now() + WRONG_CODES_MS);
          await tx.authChallenge.create({ data: { ...this.triesOf(userId), attemptCount: 1, expiresAt: until } });
          return { tries: 1, until };
        }
        if (open.attemptCount < MAX_WRONG_CODES) await tx.authChallenge.update({ where: { id: open.id }, data: { attemptCount: { increment: 1 } } });
        return { tries: open.attemptCount + 1, until: open.expiresAt };
      }),
    );
  }

  private async takeTryBack(userId: string): Promise<void> {
    await this.system(() => this.prisma.authChallenge.updateMany({ where: { ...this.triesOf(userId), attemptCount: { gt: 0 } }, data: { attemptCount: { decrement: 1 } } }));
  }

  private async forgetTries(userId: string): Promise<void> {
    await this.system(() => this.prisma.authChallenge.updateMany({ where: this.triesOf(userId), data: { consumedAt: new Date() } }));
  }
}

/** `instead`: what still works meanwhile, such as ", or use your fingerprint". */
export function tooManyCodes(until: Date, instead = ''): BadRequestException {
  const retryAfterSeconds = Math.max(1, Math.ceil((until.getTime() - Date.now()) / 1000));
  const minutes = Math.ceil(retryAfterSeconds / 60);
  return new BadRequestException({
    statusCode: 400,
    code: 'TOO_MANY_CODES',
    message: `Too many wrong codes. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}${instead}.`,
    details: { retryAfterSeconds },
  });
}
