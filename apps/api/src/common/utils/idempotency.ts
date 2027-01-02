import { Prisma } from '@prisma/client';
import { ConflictException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { isPhoneAppRequest } from '../context/phone-app-request';

/** How long a key gives back what it made. The nightly clean-up takes it away afterwards. */
export const IDEMPOTENCY_KEY_DAYS = 90;

/**
 * Found in the keys an import makes itself, from the id of an order or payment in a connected account. They have no
 * end date: the same order or payment is read again when a connection is removed and added again, however much later.
 */
export const IMPORT_KEY_MARKS = [':shopify-order:', ':woocommerce-order:', ':razorpay-payment:'];

export function idempotencyFingerprint(value: unknown): string {
  const canonical = (item: unknown): unknown => Array.isArray(item) ? item.map(canonical)
    : item && typeof item === 'object' ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => [key, canonical(child)])) : item;
  return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
}
/** The contents of a request, without the key it was sent under (a header and a body field give the same). */
export function requestFingerprint(dto: object): string {
  const { idempotencyKey: _key, ...payload } = dto as { idempotencyKey?: string };
  return idempotencyFingerprint(payload);
}
/** A key that was already used for something else. A phone app also gets a code of its own for it. */
export function keyReused(message = 'Idempotency key already used for a different operation payload') {
  return new ConflictException(isPhoneAppRequest() ? { code: 'IDEMPOTENCY_KEY_REUSED', message } : message);
}
export function assertIdempotentPayload(prior: { fingerprint?: string } | null, fingerprint: string) {
  if (prior?.fingerprint && prior.fingerprint !== fingerprint) throw keyReused();
}
/** For creates that answer a repeat without reading its contents: only a phone app is refused other contents. */
export function assertSamePhoneRequest(prior: { fingerprint?: string } | null, fingerprint: string) {
  if (isPhoneAppRequest()) assertIdempotentPayload(prior, fingerprint);
}

const SCOPE_SEPARATOR = ':';

function compose(scope: string | undefined, key: string) {
  return scope ? `${scope}${SCOPE_SEPARATOR}${key}` : key;
}

export async function getIdempotentResult<T>(
  tx: Prisma.TransactionClient,
  key: string | undefined,
  scope?: string,
): Promise<T | null> {
  if (!key) return null;
  const composed = compose(scope, key);
  const found = await tx.idempotencyKey.findUnique({
    where: { key: composed },
    select: { result: true, expiresAt: true },
  });
  // An expired key no longer replays; the caller's setIdempotentResult upsert
  // then overwrites it with the fresh result.
  if (!found || (found.expiresAt && found.expiresAt.getTime() <= Date.now())) return null;
  return (found.result as T | undefined) ?? null;
}

export async function setIdempotentResult(
  tx: Prisma.TransactionClient,
  key: string | undefined,
  value: Prisma.InputJsonValue,
  userId?: string,
  scope?: string,
  ttlSeconds?: number,
) {
  if (!key) return;
  const composed = compose(scope, key);
  const forGood = ttlSeconds === undefined && IMPORT_KEY_MARKS.some((mark) => composed.includes(mark));
  const expiresAt = forGood ? null : new Date(Date.now() + (ttlSeconds ?? IDEMPOTENCY_KEY_DAYS * 86_400) * 1000);
  await tx.idempotencyKey.upsert({
    where: { key: composed },
    update: { result: value, userId: userId ?? null, expiresAt },
    create: { key: composed, scope: scope ?? null, result: value, userId: userId ?? null, expiresAt },
  });
}

/** Frees the key: what was kept under it did not come about, so the same request may be sent again. */
export async function forgetIdempotentResult(tx: Prisma.TransactionClient, key: string | undefined, scope?: string) {
  if (key) await tx.idempotencyKey.deleteMany({ where: { key: compose(scope, key) } });
}

/** Read cached idempotency result without failing the caller when storage is unavailable. */
export async function tryGetIdempotentResult<T>(
  tx: Prisma.TransactionClient,
  key: string | undefined,
  scope?: string,
): Promise<T | null> {
  try {
    return await getIdempotentResult<T>(tx, key, scope);
  } catch {
    return null;
  }
}

/** Persist idempotency result without failing the caller when storage is unavailable. */
export async function trySetIdempotentResult(
  tx: Prisma.TransactionClient,
  key: string | undefined,
  value: Prisma.InputJsonValue,
  userId?: string,
  scope?: string,
  ttlSeconds?: number,
) {
  try {
    await setIdempotentResult(tx, key, value, userId, scope, ttlSeconds);
  } catch {
    // PO/payment create should succeed even if idempotency storage is missing or misconfigured.
  }
}

/**
 * Holds the key for the rest of the transaction, so two requests with the same key (a retry sent while the first is
 * still running) run one after the other: the second then finds the first's result instead of creating a twin.
 */
export async function lockIdempotencyKey(tx: Prisma.TransactionClient, key: string | undefined, scope?: string) {
  if (!key) return;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`idempotency:${compose(scope, key)}`}, 0))`;
}

/**
 * Lets one transaction at a time past, for each name: the next one waits until it has ended, and then sees what it has saved. A row is really written for that. A
 * serializable transaction goes by what was there when it began, so one that waited at a mere lock would go on without the other; at a row it is refused, and
 * `runSerializableTxWithRetry` begins it again.
 */
export async function takeTurn(tx: Prisma.TransactionClient, name: string) {
  const key = `turn:${name}`;
  await tx.$executeRaw`INSERT INTO idempotency_keys (id, key, scope, result) VALUES (gen_random_uuid(), ${key}, 'turn', '{}'::jsonb) ON CONFLICT (key) DO UPDATE SET created_at = now()`;
}
