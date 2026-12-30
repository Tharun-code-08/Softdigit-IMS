import { CrmContactPointKind, type Prisma } from '@prisma/client';
import { toE164 } from '../../../common/otp/phone';

export type TypedContact = { phone?: string | null; email?: string | null };
export type Point = { kind: CrmContactPointKind; value: string };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * What a typed phone and email are compared by. A number that is no mobile number (a landline, junk) is kept on
 * the contact as typed, but never says that two people are the same.
 */
export function pointsOf({ phone, email }: TypedContact): Point[] {
  const number = phone ? toE164(phone) : null;
  const mail = email?.trim().toLowerCase();
  return [
    ...(number ? [{ kind: CrmContactPointKind.PHONE, value: number }] : []),
    ...(mail && EMAIL.test(mail) ? [{ kind: CrmContactPointKind.EMAIL, value: mail }] : []),
  ];
}

const matching = (companyId: string, points: Point[]): Prisma.CrmContactPointWhereInput => ({ companyId, OR: points.map(({ kind, value }) => ({ kind, value })) });

/** The person behind these points. The phone decides when phone and email belong to two people. */
export async function personWith(db: Prisma.TransactionClient, companyId: string, points: Point[]): Promise<string | null> {
  if (points.length === 0) return null;
  const found = await db.crmContactPoint.findMany({ where: matching(companyId, points), select: { kind: true, personId: true } });
  return (found.find((one) => one.kind === CrmContactPointKind.PHONE) ?? found[0])?.personId ?? null;
}

/**
 * The person with these points, made when new. Two requests with the same new number at once end with one person:
 * the second insert of a point waits for the first and is skipped, and the point then names the first one's person.
 */
export async function findOrMakePerson(tx: Prisma.TransactionClient, companyId: string, points: Point[]): Promise<string> {
  let personId = await personWith(tx, companyId, points);
  const made = personId === null;
  personId ??= (await tx.crmPerson.create({ data: { companyId }, select: { id: true } })).id;
  if (points.length === 0) return personId;
  await tx.crmContactPoint.createMany({ data: points.map((point) => ({ ...point, companyId, personId: personId! })), skipDuplicates: true });
  if (!made) return personId;
  const winner = (await personWith(tx, companyId, points))!;
  if (winner !== personId) {
    await tx.crmContactPoint.updateMany({ where: { companyId, personId }, data: { personId: winner } });
    await tx.crmPerson.delete({ where: { id: personId } });
  }
  return winner;
}

export type ContactInput = TypedContact & { name: string; organisation?: string | null; city?: string | null; gstin?: string | null };

/** The organisation of a shop by name, made when new. */
async function organisationOf(tx: Prisma.TransactionClient, companyId: string, shopId: string | null, input: ContactInput): Promise<string | null> {
  const name = input.organisation?.trim();
  if (!name) return null;
  const known = await tx.crmOrganisation.findFirst({ where: { companyId, shopId, name: { equals: name, mode: 'insensitive' } }, select: { id: true, gstin: true } });
  if (known) {
    if (input.gstin && !known.gstin) await tx.crmOrganisation.update({ where: { id: known.id }, data: { gstin: input.gstin } });
    return known.id;
  }
  return (await tx.crmOrganisation.create({ data: { companyId, shopId, name, gstin: input.gstin ?? null, city: input.city ?? null }, select: { id: true } })).id;
}

/** What this shop knows about the person: made when new; empty places are filled, nothing is overwritten. */
export async function findOrMakeContact(tx: Prisma.TransactionClient, companyId: string, shopId: string | null, personId: string, input: ContactInput) {
  const organisationId = await organisationOf(tx, companyId, shopId, input);
  const typed = { name: input.name.trim(), phone: input.phone?.trim() || null, email: input.email?.trim().toLowerCase() || null, city: input.city?.trim() || null };
  await tx.crmContact.createMany({ data: [{ companyId, shopId, personId, organisationId, ...typed }], skipDuplicates: true });
  const contact = await tx.crmContact.findFirstOrThrow({ where: { companyId, shopId, personId } });
  const missing = Object.fromEntries((['phone', 'email', 'city'] as const).filter((field) => !contact[field] && typed[field]).map((field) => [field, typed[field]]));
  if (!contact.organisationId && organisationId) Object.assign(missing, { organisationId });
  return Object.keys(missing).length > 0 ? tx.crmContact.update({ where: { id: contact.id }, data: missing }) : contact;
}
