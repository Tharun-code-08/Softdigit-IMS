import { MarketingRecipientStatus, type Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';

/**
 * What the mail provider reported about one campaign email, written onto its recipient row. These are the only
 * writes to the recipient table made outside the campaign service: the delivery webhook (email-senders) calls
 * them, so the table stays owned by the Control Center's campaigns.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The recipient is found by the `recipient` tag the sender put on the mail, then by the provider's message id (which can arrive after the first event). */
export function recipientLocator(tag: string | undefined, providerMessageId: string): Prisma.MarketingCampaignRecipientWhereInput {
  return tag && UUID.test(tag) ? { OR: [{ id: tag }, { providerMessageId }] } : { providerMessageId };
}

type Db = Pick<PrismaService, 'marketingCampaignRecipient'>;
const SENT_OR_SENDING = [MarketingRecipientStatus.SENDING, MarketingRecipientStatus.SENT];
const LIVE = [...SENT_OR_SENDING, MarketingRecipientStatus.DELIVERED];

export async function recordRecipientDelivered(db: Db, where: Prisma.MarketingCampaignRecipientWhereInput, at: Date) {
  await db.marketingCampaignRecipient.updateMany({ where: { ...where, status: { in: SENT_OR_SENDING } }, data: { status: MarketingRecipientStatus.DELIVERED, deliveredAt: at } });
}

export async function recordRecipientBounced(db: Db, where: Prisma.MarketingCampaignRecipientWhereInput, detail: string) {
  await db.marketingCampaignRecipient.updateMany({ where: { ...where, status: { in: LIVE } }, data: { status: MarketingRecipientStatus.BOUNCED, lastError: `Not delivered: ${detail}`.slice(0, 300) } });
}

export async function recordRecipientComplained(db: Db, where: Prisma.MarketingCampaignRecipientWhereInput) {
  await db.marketingCampaignRecipient.updateMany({ where: { ...where, status: { in: LIVE } }, data: { status: MarketingRecipientStatus.COMPLAINED, lastError: 'The recipient marked this email as spam.' } });
}

export async function recordRecipientRejected(db: Db, where: Prisma.MarketingCampaignRecipientWhereInput, reason: string) {
  await db.marketingCampaignRecipient.updateMany({
    where: { ...where, status: { in: SENT_OR_SENDING } },
    data: { status: MarketingRecipientStatus.FAILED, lastError: `Rejected by the mail provider: ${reason}`.slice(0, 300) },
  });
}

/** The first open sets the time; every open adds one. Mail apps that preload images make the count approximate. */
export async function recordRecipientOpened(db: Db, where: Prisma.MarketingCampaignRecipientWhereInput, at: Date) {
  await db.marketingCampaignRecipient.updateMany({ where: { ...where, firstOpenedAt: null }, data: { firstOpenedAt: at } });
  await db.marketingCampaignRecipient.updateMany({ where, data: { openCount: { increment: 1 } } });
}

export async function recordRecipientClicked(db: Db, where: Prisma.MarketingCampaignRecipientWhereInput, at: Date) {
  await db.marketingCampaignRecipient.updateMany({ where: { ...where, firstClickedAt: null }, data: { firstClickedAt: at } });
  await db.marketingCampaignRecipient.updateMany({ where, data: { clickCount: { increment: 1 } } });
}
