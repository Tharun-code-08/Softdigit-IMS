import type { PrismaService } from '../../prisma/prisma.service';

/** Whose email this is: the customer or the supplier it goes to. */
export type PartyRef = { customerId?: string | null; supplierId?: string | null };

const MAX_SUGGESTIONS = 12;

/**
 * The addresses on a customer's or supplier's record, for the composer to pick from: the one on the
 * record first, then each contact person's. Never throws: a missing record gives no suggestions.
 */
export async function partyEmailSuggestions(
  prisma: Pick<PrismaService, 'customer' | 'supplier' | 'partyContact' | 'supplierContact'>,
  companyId: string,
  party?: PartyRef,
): Promise<string[]> {
  if (!party?.customerId && !party?.supplierId) return [];
  const found: Array<string | null | undefined> = [];
  try {
    if (party.customerId) {
      const [customer, contacts] = await Promise.all([
        // A customer belongs to a shop; the shop belongs to the company.
        prisma.customer.findFirst({ where: { id: party.customerId, shop: { companyId } }, select: { email: true } }),
        prisma.partyContact.findMany({
          where: { companyId, customerId: party.customerId, isActive: true, email: { not: null } },
          orderBy: [{ isPrimary: 'desc' }, { name: 'asc' }],
          select: { email: true },
          take: MAX_SUGGESTIONS,
        }),
      ]);
      found.push(customer?.email, ...contacts.map((c) => c.email));
    }
    if (party.supplierId) {
      const [supplier, contacts, people] = await Promise.all([
        prisma.supplier.findFirst({ where: { id: party.supplierId, companyId }, select: { email: true } }),
        prisma.partyContact.findMany({
          where: { companyId, supplierId: party.supplierId, isActive: true, email: { not: null } },
          orderBy: [{ isPrimary: 'desc' }, { name: 'asc' }],
          select: { email: true },
          take: MAX_SUGGESTIONS,
        }),
        prisma.supplierContact.findMany({
          where: { supplierId: party.supplierId, email: { not: null } },
          orderBy: { isPrimary: 'desc' },
          select: { email: true },
          take: MAX_SUGGESTIONS,
        }),
      ]);
      found.push(supplier?.email, ...contacts.map((c) => c.email), ...people.map((c) => c.email));
    }
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const raw of found) {
    const address = raw?.trim().toLowerCase();
    if (address && !out.includes(address)) out.push(address);
    if (out.length >= MAX_SUGGESTIONS) break;
  }
  return out;
}
