import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { signEmailPreferencesToken, verifyEmailPreferencesToken } from '../../common/mail/email-preferences-token';
import { resolvePublicWebOrigin } from '../../common/mail/portal-url';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';

/** The email groups as people see them in their settings: only product tips can be switched off. */
export const EMAIL_GROUPS = [
  { key: 'security', label: 'Security', description: 'Sign-in codes, password resets and alerts about your account.', canTurnOff: false },
  { key: 'account', label: 'Account', description: 'Welcome, invitations, role changes and notices about your workspace.', canTurnOff: false },
  { key: 'billing', label: 'Billing', description: 'Trial reminders, receipts and invoices, and payment problems.', canTurnOff: false },
  { key: 'tips', label: 'Product tips', description: 'Ideas for getting more out of SoftdigitIMS, and a monthly update.', canTurnOff: true },
] as const;

export function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!domain) return email;
  return `${local.slice(0, Math.min(2, local.length))}•••@${domain}`;
}

type TipsChoice = { userId: string; email: string; productTips: boolean };

/**
 * Who wants product-tip emails (email plan slice 7). A person's own choice wins; until they make
 * one, the marketing choice they made when signing up decides (off unless they ticked it). The
 * workspace-wide switch (Company.platformMarketingOptOut) is checked by the sender on top.
 */
@Injectable()
export class EmailPreferencesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  private env = (key: string) => {
    const value = this.config.get<string>(key) ?? process.env[key];
    return value ? String(value).trim() : undefined;
  };

  private system<T>(fn: () => Promise<T>): Promise<T> {
    return TenantContext.runWithSystemAccess(fn);
  }

  private async choice(where: { id: string } | { email: string }): Promise<TipsChoice | null> {
    const user = await this.system(() =>
      this.prisma.user.findUnique({
        where: 'id' in where ? { id: where.id } : { email: where.email },
        select: {
          id: true,
          email: true,
          productTipsOptIn: true,
          deletedAt: true,
          consents: { orderBy: { acceptedAt: 'desc' }, take: 1, select: { marketingOptIn: true } },
        },
      }),
    );
    if (!user || user.deletedAt) return null;
    return { userId: user.id, email: user.email, productTips: user.productTipsOptIn ?? user.consents[0]?.marketingOptIn ?? false };
  }

  /** For the sender of a product tip: whether this address wants them, and its unsubscribe links. */
  async tipsFor(email: string): Promise<{ wants: boolean; unsubscribePageUrl?: string; oneClickUrl?: string }> {
    const found = await this.choice({ email: email.trim().toLowerCase() }).catch(() => null);
    if (!found?.productTips) return { wants: false };
    const token = signEmailPreferencesToken(found.userId, this.env);
    const origin = resolvePublicWebOrigin(this.config);
    return {
      wants: true,
      unsubscribePageUrl: `${origin}/email-preferences/unsubscribe?token=${encodeURIComponent(token)}`,
      // RFC 8058 one-click: mail providers POST here themselves, so it is the API route.
      oneClickUrl: `${origin}/api/v1/email-preferences/unsubscribe?token=${encodeURIComponent(token)}`,
    };
  }

  async getMine(userId: string) {
    const found = await this.choice({ id: userId });
    if (!found) throw new NotFoundException('Account not found');
    return { email: found.email, groups: EMAIL_GROUPS.map((g) => ({ ...g, enabled: g.canTurnOff ? found.productTips : true })) };
  }

  async setMine(userId: string, productTips: boolean) {
    await this.setTips(userId, productTips);
    return this.getMine(userId);
  }

  /** What the unsubscribe page shows before anyone clicks (opening the link changes nothing). */
  async preview(token: string) {
    const found = await this.byToken(token);
    return { email: maskEmail(found.email), productTips: found.productTips };
  }

  async unsubscribe(token: string) {
    const found = await this.byToken(token);
    await this.setTips(found.userId, false);
    return { email: maskEmail(found.email), productTips: false };
  }

  async resubscribe(token: string) {
    const found = await this.byToken(token);
    await this.setTips(found.userId, true);
    return { email: maskEmail(found.email), productTips: true };
  }

  /** A spam complaint about a product tip counts as unsubscribing. */
  async optOutByEmail(email: string): Promise<void> {
    const found = await this.choice({ email: email.trim().toLowerCase() });
    if (found) await this.setTips(found.userId, false);
  }

  private async byToken(token: string): Promise<TipsChoice> {
    const userId = verifyEmailPreferencesToken(token, this.env);
    if (!userId) throw new BadRequestException('This unsubscribe link is not valid. Open the full link from the email, or change your emails in Settings.');
    const found = await this.choice({ id: userId });
    if (!found) throw new NotFoundException('This account no longer exists.');
    return found;
  }

  private async setTips(userId: string, productTips: boolean): Promise<void> {
    await this.system(() =>
      this.prisma.user.update({ where: { id: userId }, data: { productTipsOptIn: productTips, productTipsUpdatedAt: new Date() } }),
    );
  }
}
