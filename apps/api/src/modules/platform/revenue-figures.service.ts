import { Injectable } from '@nestjs/common';
import { SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { listPriceMrrInr, paidMrrPaise } from '../../common/plans/mrr';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';

export interface ShopRevenue {
  /** What the shop actually pays per month, before GST, after refunds (paise). */
  paidMrrPaise: number;
  /** The list price per month for the shop's price list (INR). Shown beside the paid figure. */
  listMrrInr: number;
  /** True when no payment of the shop has a recorded paid period, so the paid figure is a gap, not a zero. */
  notCounted: boolean;
}

export interface RevenueFigures {
  /** Main figures: money actually paid, before GST, spread over the paid period, minus refunds. */
  mrrInr: number;
  arrInr: number;
  /** List price beside it (price list of each shop's latest paid payment, agreed Enterprise price, 0 if complimentary). */
  listPriceMrrInr: number;
  listPriceArrInr: number;
  paidShops: number;
  /** Paid shops whose payments pre-date recorded periods: shown as "N paid shops not counted". */
  notCountedShops: number;
  perShop: Map<string, ShopRevenue>;
}

/**
 * The one definition of MRR and ARR for the Control Center (docs/platform-admin/metrics.md). The Overview, the Revenue
 * page, the shop page and the MRR milestone alerts all read this, so they can never disagree.
 * Runs platform-wide: call inside TenantContext.runWithSystemAccess (the public methods do).
 */
@Injectable()
export class RevenueFiguresService {
  constructor(private readonly prisma: PrismaService) {}

  compute(now = new Date(), only?: string | string[]): Promise<RevenueFigures> {
    return TenantContext.runWithSystemAccess(() => this.build(now, only === undefined ? undefined : Array.isArray(only) ? only : [only]));
  }

  private async build(now: Date, onlyIds?: string[]): Promise<RevenueFigures> {
    const shops = await this.prisma.company.findMany({
      where: {
        isActive: true,
        subscriptionStatus: SubscriptionStatus.ACTIVE,
        subscriptionPlan: { not: SubscriptionPlan.TRIAL },
        ...(onlyIds ? { id: { in: onlyIds } } : {}),
      },
      select: {
        id: true,
        subscriptionPlan: true,
        billingCycle: true,
        complimentary: true,
        planOverride: { select: { agreedYearlyPaise: true } },
      },
    });
    const perShop = new Map<string, ShopRevenue>();
    if (shops.length === 0) {
      return { mrrInr: 0, arrInr: 0, listPriceMrrInr: 0, listPriceArrInr: 0, paidShops: 0, notCountedShops: 0, perShop };
    }
    const payers = shops.filter((s) => !s.complimentary);
    const payments = await this.prisma.subscriptionPayment.findMany({
      where: { companyId: { in: payers.map((s) => s.id) }, status: 'paid', consumedAt: { not: null } },
      orderBy: { consumedAt: 'desc' },
      select: {
        companyId: true,
        netPaise: true,
        amountPaise: true,
        taxPaise: true,
        creditPaise: true,
        refundedPaise: true,
        billingCycle: true,
        periodStartsAt: true,
        periodEndsAt: true,
        pricingVersion: true,
      },
    });
    const byCompany = new Map<string, typeof payments>();
    for (const p of payments) {
      if (!p.companyId) continue;
      const list = byCompany.get(p.companyId);
      if (list) list.push(p);
      else byCompany.set(p.companyId, [p]);
    }
    let paidPaise = 0;
    let listInr = 0;
    let notCounted = 0;
    for (const shop of shops) {
      const mine = byCompany.get(shop.id) ?? [];
      const list = listPriceMrrInr({
        plan: shop.subscriptionPlan,
        cycle: shop.billingCycle,
        pricingVersion: mine[0]?.pricingVersion ?? null,
        agreedYearlyPaise: shop.planOverride?.agreedYearlyPaise ?? null,
        complimentary: shop.complimentary,
      });
      let paid = 0;
      let recorded = false;
      for (const p of mine) {
        const v = paidMrrPaise(p, now);
        if (v === null) continue;
        recorded = true;
        paid += v;
      }
      const notCountedShop = !shop.complimentary && !recorded;
      perShop.set(shop.id, { paidMrrPaise: Math.round(paid), listMrrInr: list, notCounted: notCountedShop });
      paidPaise += paid;
      listInr += list;
      if (notCountedShop) notCounted++;
    }
    const mrrInr = Math.round(paidPaise / 100);
    return {
      mrrInr,
      arrInr: Math.round((paidPaise * 12) / 100),
      listPriceMrrInr: listInr,
      listPriceArrInr: listInr * 12,
      paidShops: payers.length,
      notCountedShops: notCounted,
      perShop,
    };
  }
}
