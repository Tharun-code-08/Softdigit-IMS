import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { CrmMarketplace } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import type { Typed } from '../forms/form-content';
import { IntakeService } from '../forms/intake.service';
import type { Connector, Enquiry } from './connector';

/** A moment ahead of ours is a clock that is wrong, or a date that was read wrong. */
const before = (at: Date | null, now: Date): Date | null => (at && at <= now ? at : null);

export function typedEnquiry(connector: Pick<Connector, 'key' | 'name'>, enquiry: Enquiry, now: Date): Typed {
  return {
    name: enquiry.name ?? enquiry.phone ?? enquiry.email ?? `${connector.name} buyer`,
    phone: enquiry.phone,
    email: enquiry.email,
    city: enquiry.city,
    message: enquiry.message,
    answers: [...(enquiry.product ? [{ question: 'Product asked for', answer: enquiry.product }] : []), ...enquiry.more],
    campaign: null,
    // Asking a seller on a marketplace is not permission to send offers.
    ticks: [],
    textVersion: null,
    marketplace: connector.key,
    product: enquiry.product,
    productGroup: enquiry.category ?? enquiry.product?.slice(0, 100) ?? null,
    askedAt: before(enquiry.at, now)?.toISOString() ?? null,
  };
}

/** What tells an enquiry apart: the marketplace's number for it, else what it says. Kept as a mark, which names nobody. */
export function markOf(enquiry: Enquiry, now: Date): string {
  const { id, at, name, phone, email, product, message } = enquiry;
  const said = id ?? JSON.stringify([at?.toISOString() ?? now.toISOString().slice(0, 10), name, phone, email, product, message]);
  return createHash('sha256').update(said).digest('hex');
}

/** The common entrance of all marketplaces (#1174): hands each enquiry to the intake of the forms, once. */
@Injectable()
export class MarketplaceIntake {
  constructor(
    private readonly prisma: PrismaService,
    private readonly intake: IntakeService,
  ) {}

  /** Runs as the company of the connection. At most `most` new ones; `all` says whether that was everything. */
  async take(connection: CrmMarketplace, connector: Connector, enquiries: Enquiry[], most: number, now = new Date()): Promise<{ taken: number; all: boolean }> {
    const { id, companyId, shopId, marketplace } = connection;
    const marked = new Map(enquiries.map((enquiry) => [markOf(enquiry, now), enquiry]));
    const known = new Set((await this.prisma.crmMarketplaceEnquiry.findMany({ where: { companyId, marketplace, mark: { in: [...marked.keys()] } }, select: { mark: true } })).map((one) => one.mark));
    // The oldest first, so that the next run goes on where this one stops.
    const fresh = [...marked].filter(([mark]) => !known.has(mark)).sort(([, a], [, b]) => (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0));
    let taken = 0;
    for (const [mark, enquiry] of fresh.slice(0, most)) {
      if (await this.intake.keep({ form: { id, companyId, shopId }, via: 'MARKETPLACE', externalId: mark, typed: typedEnquiry(connector, enquiry, now), marketplace, quiet: true })) taken += 1;
    }
    if (taken > 0) await this.intake.wake();
    return { taken, all: fresh.length <= most };
  }
}
