import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { signEmailPreferencesToken, verifyScopedEmailPreferencesToken, type PreferencesScope } from '../../common/mail/email-preferences-token';
import { resolvePublicWebOrigin } from '../../common/mail/portal-url';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';

/** The email groups as people see them in their settings: only product tips and news can be switched off. */
export const EMAIL_GROUPS = [
  { key: 'security', label: 'Security', description: 'Sign-in codes, password resets and alerts about your account.', canTurnOff: false },
  { key: 'account', label: 'Account', description: 'Welcome, invitations, role changes and notices about your workspace.', canTurnOff: false },
  { key: 'billing', label: 'Billing', description: 'Trial reminders, receipts and invoices, and payment problems.', canTurnOff: false },
  { key: 'tips', label: 'Product tips', description: 'Ideas for getting more out of SoftdigitIMS, and a monthly update.', canTurnOff: true },
  { key: 'news', label: 'News and offers', description: 'Occasional news about SoftdigitIMS and offers from our team. You get these only if you ask for them.', canTurnOff: true },
] as const;

export function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!domain) return email;
  return `${local.slice(0, Math.min(2, local.length))}•••@${domain}`;
}

type Choice = { userId: string; email: string; productTips: boolean; news: boolean };

/** Where a change to the news-and-offers choice came from, kept with it. */
export type NewsChangeSource = 'settings' | 'unsubscribe_link' | 'resubscribe_link' | 'complaint';

/**
 * Who wants product-tip emails (email plan slice 7) and news and offers (mail plan 3.1). For tips a
 * person's own choice wins; until they make one, the marketing choice they made when signing up
 * decides (off unless they ticked it). News and offers are on only when the person asked: the sign-up
 * box, or the switch in their settings. The workspace-wide switch (Company.platformMarketingOptOut)
 * is checked by the sender on top.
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

  private async choice(where: { id: string } | { email: string }): Promise<Choice | null> {
    const user = await this.system(() =>
      this.prisma.user.findUnique({
        where: 'id' in where ? { id: where.id } : { email: where.email },
        select: {
          id: true,
          email: true,
          productTipsOptIn: true,
          marketingOptIn: true,
          deletedAt: true,
          consents: { orderBy: { acceptedAt: 'desc' }, take: 1, select: { marketingOptIn: true } },
        },
      }),
    );
    if (!user || user.deletedAt) return null;
    return {
      userId: user.id,
      email: user.email,
      productTips: user.productTipsOptIn ?? user.consents[0]?.marketingOptIn ?? false,
      news: user.marketingOptIn,
    };
  }

  private links(userId: string, scope: PreferencesScope) {
    const token = signEmailPreferencesToken(userId, this.env, scope);
    const origin = resolvePublicWebOrigin(this.config);
    return {
      unsubscribePageUrl: `${origin}/email-preferences/unsubscribe?token=${encodeURIComponent(token)}`,
      // RFC 8058 one-click: mail providers POST here themselves, so it is the API route.
      oneClickUrl: `${origin}/api/v1/email-preferences/unsubscribe?token=${encodeURIComponent(token)}`,
    };
  }

  /** The unsubscribe links for a campaign email to this person: they switch off news and offers, nothing else. */
  newsLinksFor(userId: string): { unsubscribePageUrl: string; oneClickUrl: string } {
    return this.links(userId, 'news');
  }

  /** For the sender of a product tip: whether this address wants them, and its unsubscribe links. */
  async tipsFor(email: string): Promise<{ wants: boolean; unsubscribePageUrl?: string; oneClickUrl?: string }> {
    const found = await this.choice({ email: email.trim().toLowerCase() }).catch(() => null);
    if (!found?.productTips) return { wants: false };
    return { wants: true, ...this.links(found.userId, 'tips') };
  }

  async getMine(userId: string) {
    const found = await this.choice({ id: userId });
    if (!found) throw new NotFoundException('Account not found');
    const enabled = (key: string) => (key === 'tips' ? found.productTips : key === 'news' ? found.news : true);
    return { email: found.email, groups: EMAIL_GROUPS.map((g) => ({ ...g, enabled: g.canTurnOff ? enabled(g.key) : true })) };
  }

  /** Changes what the person chose in their settings; what is left out stays as it was. */
  async setMine(userId: string, change: { productTips?: boolean; news?: boolean }) {
    if (change.productTips !== undefined) await this.setTips(userId, change.productTips);
    if (change.news !== undefined) await this.setNews(userId, change.news, 'settings');
    return this.getMine(userId);
  }

  /**
   * What the unsubscribe page shows before anyone clicks (opening the link changes nothing). `enabled` is the
   * choice the link controls; `productTips` is the same value for a tips link, as the page used to read it.
   */
  async preview(token: string) {
    const { found, scope } = await this.byToken(token);
    return this.shown(found, scope, scope === 'news' ? found.news : found.productTips);
  }

  async unsubscribe(token: string) {
    const { found, scope } = await this.byToken(token);
    if (scope === 'news') await this.setNews(found.userId, false, 'unsubscribe_link');
    else await this.setTips(found.userId, false);
    return this.shown(found, scope, false);
  }

  async resubscribe(token: string) {
    const { found, scope } = await this.byToken(token);
    if (scope === 'news') await this.setNews(found.userId, true, 'resubscribe_link');
    else await this.setTips(found.userId, true);
    return this.shown(found, scope, true);
  }

  /** A spam complaint about a product tip counts as unsubscribing. */
  async optOutByEmail(email: string): Promise<void> {
    const found = await this.choice({ email: email.trim().toLowerCase() });
    if (found) await this.setTips(found.userId, false);
  }

  private shown(found: Choice, scope: PreferencesScope, enabled: boolean) {
    return {
      email: maskEmail(found.email),
      scope,
      enabled,
      // Read by the unsubscribe page for tips links before it knew about scopes.
      ...(scope === 'tips' ? { productTips: enabled } : {}),
    };
  }

  private async byToken(token: string): Promise<{ found: Choice; scope: PreferencesScope }> {
    const verified = verifyScopedEmailPreferencesToken(token, this.env);
    if (!verified) throw new BadRequestException('This unsubscribe link is not valid. Open the full link from the email, or change your emails in Settings.');
    const found = await this.choice({ id: verified.userId });
    if (!found) throw new NotFoundException('This account no longer exists.');
    return { found, scope: verified.scope };
  }

  private async setNews(userId: string, on: boolean, source: NewsChangeSource): Promise<void> {
    await this.system(() =>
      this.prisma.user.update({ where: { id: userId }, data: { marketingOptIn: on, marketingOptInAt: new Date(), marketingOptInSource: source } }),
    );
  }

  private async setTips(userId: string, productTips: boolean): Promise<void> {
    await this.system(() =>
      this.prisma.user.update({ where: { id: userId }, data: { productTipsOptIn: productTips, productTipsUpdatedAt: new Date() } }),
    );
  }
}
