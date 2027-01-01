import { ConflictException } from '@nestjs/common';
import { CrmContactPointKind, type CrmContact, type Prisma } from '@prisma/client';
import { toE164 } from '../../../common/otp/phone';
import { isEmailAddress } from './email-address';

type Tx = Prisma.TransactionClient;
export type TypedContact = { phone?: string | null; email?: string | null };
export type Point = { kind: CrmContactPointKind; value: string };

/**
 * What a typed phone and email are compared by. A number that is no mobile number (a landline, junk) is kept on
 * the contact as typed, but never says that two people are the same.
 */
export function pointsOf({ phone, email }: TypedContact): Point[] {
  const number = phone ? toE164(phone) : null;
  const mail = email?.trim().toLowerCase();
  return [
    ...(number ? [{ kind: CrmContactPointKind.PHONE, value: number }] : []),
    ...(mail && isEmailAddress(mail) ? [{ kind: CrmContactPointKind.EMAIL, value: mail }] : []),
  ];
}

export const digitsOf = (phone: string | null | undefined): string | null => phone?.replace(/\D/g, '') || null;

const matching = (companyId: string, points: Point[]): Prisma.CrmContactPointWhereInput => ({ companyId, OR: points.map(({ kind, value }) => ({ kind, value })) });

/** The person behind these points. The phone decides when phone and email belong to two people. */
export async function personWith(db: Tx, companyId: string, points: Point[]): Promise<string | null> {
  if (points.length === 0) return null;
  const found = await db.crmContactPoint.findMany({ where: matching(companyId, points), select: { kind: true, personId: true } });
  return (found.find((one) => one.kind === CrmContactPointKind.PHONE) ?? found[0])?.personId ?? null;
}

/**
 * The person with these points, made when new. Two requests with the same new number at once end with one person:
 * the second insert of a point waits for the first and is skipped, and the point then names the first one's person.
 * A person who is known gets a phone or an email only when they have none: a second one may be a typing mistake.
 */
export async function findOrMakePerson(tx: Tx, companyId: string, points: Point[]): Promise<string> {
  const known = await personWith(tx, companyId, points);
  if (known) {
    const have = new Set((await tx.crmContactPoint.findMany({ where: { personId: known }, select: { kind: true } })).map((one) => one.kind));
    const extra = points.filter((point) => !have.has(point.kind));
    if (extra.length > 0) await tx.crmContactPoint.createMany({ data: extra.map((point) => ({ ...point, companyId, personId: known })), skipDuplicates: true });
    return known;
  }
  const { id } = await tx.crmPerson.create({ data: { companyId }, select: { id: true } });
  if (points.length === 0) return id;
  await tx.crmContactPoint.createMany({ data: points.map((point) => ({ ...point, companyId, personId: id })), skipDuplicates: true });
  const winner = (await personWith(tx, companyId, points))!;
  if (winner !== id) {
    await tx.crmContactPoint.updateMany({ where: { companyId, personId: id }, data: { personId: winner } });
    await tx.crmPerson.delete({ where: { id } });
  }
  return winner;
}

/** Nobody else adds to, merges or removes the relationships of this person until the transaction ends. */
export async function lockPerson(tx: Tx, personId: string): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM crm_people WHERE id = ${personId}::uuid FOR UPDATE`;
}

export type ContactInput = TypedContact & { name: string; organisation?: string | null; city?: string | null; gstin?: string | null };

/** The organisation of a shop by name, made when new. */
export async function organisationOf(tx: Tx, companyId: string, shopId: string | null, input: Pick<ContactInput, 'organisation' | 'city' | 'gstin'>): Promise<string | null> {
  const name = input.organisation?.trim();
  if (!name) return null;
  const known = await tx.crmOrganisation.findFirst({ where: { companyId, shopId, name: { equals: name, mode: 'insensitive' } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, gstin: true } });
  if (known) {
    if (input.gstin && !known.gstin) await tx.crmOrganisation.update({ where: { id: known.id }, data: { gstin: input.gstin } });
    return known.id;
  }
  return (await tx.crmOrganisation.create({ data: { companyId, shopId, name, gstin: input.gstin ?? null, city: input.city ?? null }, select: { id: true } })).id;
}

export type ContactPlace = { companyId: string; shopId: string | null; personId: string; /** Who will work the lead. */ ownerId: string | null; /** Everybody in the shop sees all leads. */ shared: boolean };

/** A contact is used again only when whoever gets the lead works with it already; else they would read a colleague's words. */
export const reusable = ({ companyId, shopId, personId, ownerId, shared }: ContactPlace): Prisma.CrmContactWhereInput => ({
  companyId, shopId, personId,
  // Somebody they added themselves, before there was a lead, is the same relationship.
  ...(shared ? {} : ownerId === null ? { leads: { some: { ownerId } } } : { OR: [{ leads: { some: { ownerId } } }, { leads: { none: {} }, ownerId }] }),
});

/** The relationship for a new lead: made when new; empty places are filled, nothing is overwritten. Lock the person first. */
export async function findOrMakeContact(tx: Tx, place: ContactPlace, input: ContactInput): Promise<CrmContact> {
  const { companyId, shopId, personId } = place;
  const organisationId = await organisationOf(tx, companyId, shopId, input);
  const phone = input.phone?.trim() || null;
  const typed = { name: input.name.trim(), phone, phoneDigits: digitsOf(phone), email: input.email?.trim().toLowerCase() || null, city: input.city?.trim() || null };
  const contact = await tx.crmContact.findFirst({ where: reusable(place), orderBy: { createdAt: 'asc' } });
  if (!contact) return tx.crmContact.create({ data: { companyId, shopId, personId, organisationId, ...typed } });
  const missing = Object.fromEntries((['phone', 'phoneDigits', 'email', 'city'] as const).filter((field) => !contact[field] && typed[field]).map((field) => [field, typed[field]]));
  if (!contact.organisationId && organisationId) Object.assign(missing, { organisationId });
  return Object.keys(missing).length > 0 ? tx.crmContact.update({ where: { id: contact.id }, data: missing }) : contact;
}

/** A corrected number belongs to the same person, unless it is somebody else's already. */
export async function changePoints(tx: Tx, companyId: string, contact: Pick<CrmContact, 'id' | 'personId' | 'phone' | 'email'>, typed: TypedContact): Promise<void> {
  const points = pointsOf(typed);
  const taken = points.length === 0 ? 0 : await tx.crmContactPoint.count({ where: { companyId, personId: { not: contact.personId }, OR: points.map(({ kind, value }) => ({ kind, value })) } });
  if (taken > 0) throw new ConflictException({ code: 'OTHER_PERSON', message: 'This number or email belongs to another person. A manager can merge the two.' });
  const before = pointsOf({ phone: typed.phone === undefined ? null : contact.phone, email: typed.email === undefined ? null : contact.email });
  await releasePoints(tx, companyId, contact.personId, contact.id, before.filter((old) => !points.some((point) => point.kind === old.kind && point.value === old.value)));
  await tx.crmContactPoint.createMany({ data: points.map((point) => ({ ...point, companyId, personId: contact.personId })), skipDuplicates: true });
}

/**
 * A corrected number or email leaves this person, unless another of their contacts still has it. What was said about
 * the number stays with the number: it moves to a person of its own instead of being deleted.
 */
export async function releasePoints(tx: Tx, companyId: string, personId: string, contactId: string, points: Point[]): Promise<void> {
  for (const point of points) {
    const others = await tx.crmContact.findMany({ where: { companyId, personId, id: { not: contactId } }, select: { phone: true, email: true } });
    if (others.some((one) => pointsOf(one).some((each) => each.kind === point.kind && each.value === point.value))) continue;
    const own = await tx.crmPerson.create({ data: { companyId }, select: { id: true } });
    await tx.crmContactPoint.updateMany({ where: { companyId, personId, ...point }, data: { personId: own.id } });
    // A chat on that number goes with it, and with it what was said about messages there.
    await tx.crmConversation.updateMany({ where: { companyId, personId, address: point.value }, data: { personId: own.id } });
  }
}
