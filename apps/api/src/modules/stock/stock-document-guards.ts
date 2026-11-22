import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { getIdempotentResult } from '../../common/utils/idempotency';

type Client = Pick<Prisma.TransactionClient, 'shop' | 'product' | 'idempotencyKey'>;

/**
 * Every product on a stock document must belong to the company that owns the
 * document's plant. Row-level security hides other tenants' products from reads,
 * but foreign-key checks bypass it, so without this a document (and the stock
 * ledger rows it posts) could reference another company's product.
 */
export async function assertProductsInShopCompany(
  client: Pick<Client, 'shop' | 'product'>,
  shopId: string,
  productIds: string[],
): Promise<void> {
  const unique = [...new Set(productIds)];
  if (unique.length === 0) return;
  const shop = await client.shop.findUnique({ where: { id: shopId }, select: { companyId: true } });
  if (!shop) throw new BadRequestException('Invalid plant');
  const found = await client.product.findMany({
    where: { id: { in: unique }, ...(shop.companyId ? { companyId: shop.companyId } : {}) },
    select: { id: true },
  });
  if (found.length !== unique.length) {
    throw new BadRequestException('One or more products do not belong to this organisation');
  }
}

export type PostIdempotency = { key?: string; scope: string; documentId: string };

/**
 * Client idempotency key for posting one document. The key is bound to the
 * document, so the same key sent for another document never replays.
 */
export function postIdempotency(
  user: RequestUser,
  docType: string,
  documentId: string,
  rawKey?: string,
): PostIdempotency {
  const trimmed = rawKey?.trim();
  return {
    key: trimmed ? `${docType}:post:${documentId}:${trimmed}` : undefined,
    scope: user.companyId ? `company:${user.companyId}` : `user:${user.id}`,
    documentId,
  };
}

/** The idempotency result a successful post stores with its key. */
export function postIdempotencyResult(idem: PostIdempotency): { documentId: string } {
  return { documentId: idem.documentId };
}

/**
 * True when this exact post (same document, same client key) already went
 * through, so a retry may return the posted document instead of a conflict.
 */
export async function isReplayedPost(
  client: Pick<Client, 'idempotencyKey'>,
  idem: PostIdempotency,
): Promise<boolean> {
  if (!idem.key) return false;
  const prior = await getIdempotentResult<{ documentId?: string }>(
    client as Prisma.TransactionClient,
    idem.key,
    idem.scope,
  );
  return prior?.documentId === idem.documentId;
}
