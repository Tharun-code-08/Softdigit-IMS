import { Injectable } from '@nestjs/common';
import { matchParty, normalizeName, partiesNamed, type PartyCandidate } from '@/common/matching/name-matching';
import type { RequestUser } from '@/common/types/request-user';
import { requireCompanyId, shopIdsForUser } from '@/common/utils/shop-scope';
import { PrismaService } from '@/prisma/prisma.service';

export type FoundCustomer = { id: string; customerName: string; customerCode: string | null; shopId: string };
export type FoundSupplier = { id: string; supplierName: string; supplierCode: string | null };
export type PartyQuestion = { clarify: string; candidates?: Array<{ id: string; name: string }> };

/**
 * The customer or supplier a name means, however it is written ("aasha store", "Kumar Agency", a code, a phone number). What a
 * draft says is read by the person before anything is saved, so the only party that fits is taken; several are asked about.
 */
@Injectable()
export class PartyFinderService {
  constructor(private readonly prisma: PrismaService) {}

  async customer(user: RequestUser, said: string, shopId?: string): Promise<FoundCustomer | PartyQuestion> {
    const shops = shopIdsForUser(user);
    const rows = await this.prisma.customer.findMany({
      where: { isActive: true, shop: { companyId: requireCompanyId(user) }, ...(shopId ? { shopId } : shops?.length ? { shopId: { in: shops } } : {}) },
      select: { id: true, customerName: true, customerCode: true, phone: true, taxId: true, shopId: true },
      take: 20_000,
    });
    return pickCustomer(said, rows);
  }

  /** The suppliers and customers a whole message names, of those this person may see. */
  async namedIn(user: RequestUser, text: string, kinds: { suppliers: boolean; customers: boolean }): Promise<{ suppliers: string[]; customers: string[] }> {
    const shops = shopIdsForUser(user);
    const companyId = requireCompanyId(user);
    const [suppliers, customers] = await Promise.all([
      kinds.suppliers ? this.prisma.supplier.findMany({ where: { isActive: true, companyId }, select: { id: true, supplierName: true }, take: 20_000 }) : [],
      kinds.customers ? this.prisma.customer.findMany({ where: { isActive: true, shop: { companyId }, ...(shops?.length ? { shopId: { in: shops } } : {}) }, select: { id: true, customerName: true }, take: 20_000 }) : [],
    ]);
    const names = (rows: Array<{ id: string; name: string }>) => [...new Set(partiesNamed(text, rows.map((r) => ({ ...r, gstin: null, phone: null }))).map((p) => p.name))].slice(0, 10);
    return { suppliers: names(suppliers.map((s) => ({ id: s.id, name: s.supplierName }))), customers: names(customers.map((c) => ({ id: c.id, name: c.customerName }))) };
  }

  /** `null`: nobody on file has that name, which is no problem for a document that takes a new supplier's name. */
  async supplier(user: RequestUser, said: string): Promise<FoundSupplier | PartyQuestion | null> {
    const rows = await this.prisma.supplier.findMany({
      where: { isActive: true, companyId: requireCompanyId(user) },
      select: { id: true, supplierName: true, supplierCode: true, phone: true, taxId: true },
      take: 20_000,
    });
    return pickSupplier(said, rows);
  }
}

/** The name on file, and what the person wrote when that is another name: a wrong one is then seen before it is approved. */
export function nameAndSaid(name: string, said: string): string {
  return normalizeName(name) === normalizeName(said) || !normalizeName(said) ? name : `${name} (you wrote “${said.slice(0, 60)}”)`;
}

type Contact = { phone?: string | null; taxId?: string | null };

export function pickCustomer<R extends FoundCustomer & Contact>(said: string, rows: R[]): R | PartyQuestion {
  const found = pick(said, rows, (r) => ({ id: r.id, name: r.customerName, gstin: r.taxId ?? null, phone: r.phone ?? null }), (r) => r.customerCode);
  if ('row' in found) return found.row;
  if (found.near.length) return several('customer', said, found.near);
  return { clarify: `No customer is named "${said}". Tell the person, and offer to add them as a new customer (create_customer).` };
}

export function pickSupplier<R extends FoundSupplier & Contact>(said: string, rows: R[]): R | PartyQuestion | null {
  const found = pick(said, rows, (r) => ({ id: r.id, name: r.supplierName, gstin: r.taxId ?? null, phone: r.phone ?? null }), (r) => r.supplierCode);
  if ('row' in found) return found.row;
  return found.fits > 1 ? several('supplier', said, found.near) : null;
}

function pick<R extends { id: string }>(said: string, rows: R[], view: (row: R) => PartyCandidate, code: (row: R) => string | null): { row: R } | { near: Array<{ id: string; name: string }>; fits: number } {
  const text = said.trim();
  const direct = rows.find((r) => r.id === text || code(r)?.toLowerCase() === text.toLowerCase());
  if (direct) return { row: direct };
  const match = matchParty({ name: text, gstin: text, phone: null }, rows.map(view));
  const row = rows.find((r) => r.id === (match.id ?? match.onlyFit));
  return row ? { row } : { near: match.suggestions.map((s) => ({ id: s.id, name: s.label })), fits: match.fits ?? 0 };
}

function several(kind: 'customer' | 'supplier', said: string, near: Array<{ id: string; name: string }>): PartyQuestion {
  return { clarify: `Several ${kind}s are close to "${said}": ${near.map((p) => p.name).join(', ')}. Ask the person which one they mean, showing these names.`, candidates: near };
}
