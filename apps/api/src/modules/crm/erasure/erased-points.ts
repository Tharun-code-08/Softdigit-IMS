import { createHmac, randomBytes } from 'node:crypto';
import type { Prisma } from '@prisma/client';

type Db = Prisma.TransactionClient;

/** A company's own salt: the same number has another mark in another company, and the marks say nothing without it. */
export const ERASURE_SALT = 'crm-erasure-salt';

async function saltOf(db: Db, companyId: string): Promise<string | null> {
  return (await db.companySetting.findUnique({ where: { companyId_key: { companyId, key: ERASURE_SALT } }, select: { value: true } }))?.value ?? null;
}

const hashOf = (salt: string, value: string) => createHmac('sha256', salt).update(value.trim().toLowerCase()).digest('hex');

/** Marks the numbers (E.164) and emails of somebody whose data was deleted. */
export async function markErased(tx: Db, companyId: string, erasureId: string, values: string[]): Promise<void> {
  await tx.companySetting.createMany({ data: [{ companyId, key: ERASURE_SALT, value: randomBytes(32).toString('hex') }], skipDuplicates: true });
  const salt = (await saltOf(tx, companyId))!;
  await tx.crmErasedPoint.createMany({ data: [...new Set(values)].map((value) => ({ companyId, erasureId, hash: hashOf(salt, value) })) });
}

/** Of these numbers (E.164) and emails, the ones whose person asked for their data to be deleted, and when last. */
export async function erasedAmong(db: Db, companyId: string, values: string[]): Promise<Map<string, Date>> {
  const found = new Map<string, Date>();
  if (values.length === 0) return found;
  const salt = await saltOf(db, companyId);
  // Nobody ever asked here.
  if (!salt) return found;
  const byHash = new Map(values.map((value) => [hashOf(salt, value), value]));
  const hashes = [...byHash.keys()];
  for (let at = 0; at < hashes.length; at += 1_000) {
    for (const row of await db.crmErasedPoint.findMany({ where: { companyId, hash: { in: hashes.slice(at, at + 1_000) } }, orderBy: { createdAt: 'asc' }, select: { hash: true, createdAt: true } })) found.set(byHash.get(row.hash)!, row.createdAt);
  }
  return found;
}
