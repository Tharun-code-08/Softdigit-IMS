import { BadRequestException } from '@nestjs/common';
import { CommentedRecordType, RecordAttachmentState } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { CrmSetup } from '../setup/crm-setup.schema';
import { holders } from './lead-assignment';

/** Fields whose answer is the id of something: a team member, a product, or a file attached to the lead. */
export const REF_TYPES = ['person', 'product', 'file'] as const;
export type Ref = { name: string; commentId?: string };

type Setup = Pick<CrmSetup, 'fields'>;
type Answers = Record<string, unknown>;

const refFields = (setup: Setup, type: (typeof REF_TYPES)[number]) => setup.fields.filter((one) => one.type === type);

/** What the company's lead points to must be the company's own; a file must be one of this lead. */
export async function assertRefs(prisma: PrismaService, setup: Setup, lead: { companyId: string; shopId: string | null; id: string | null }, answers: Answers): Promise<void> {
  const given = (type: (typeof REF_TYPES)[number]) => refFields(setup, type).flatMap((field) => (typeof answers[field.key] === 'string' ? [{ field, id: answers[field.key] as string }] : []));
  const people = given('person');
  if (people.length > 0) {
    // A lead that no shop has yet may name somebody of any shop.
    const shops = lead.shopId ? [lead.shopId] : (await prisma.shop.findMany({ where: { companyId: lead.companyId, isActive: true }, select: { id: true } })).map((one) => one.id);
    const able = new Set((await Promise.all(shops.map((shop) => holders(prisma, lead.companyId, shop, 'crm_lead:write')))).flatMap((people) => people.map((one) => one.id)));
    for (const { field, id } of people) if (!able.has(id)) throw new BadRequestException(`${field.label}: choose somebody who works leads here`);
  }
  for (const { field, id } of given('product')) {
    if ((await prisma.product.count({ where: { id, companyId: lead.companyId } })) === 0) throw new BadRequestException(`${field.label}: choose a product`);
  }
  for (const { field, id } of given('file')) {
    const found = lead.id && (await prisma.recordAttachment.count({ where: { id, companyId: lead.companyId, state: RecordAttachmentState.READY, deletedAt: null, comment: { recordType: CommentedRecordType.LEAD, recordId: lead.id, deletedAt: null } } }));
    if (!found) throw new BadRequestException(`${field.label}: choose a file attached to this lead`);
  }
}

/**
 * The names behind the ids of some leads' answers, by id. A thing that is gone has none. Only answers the reader was
 * given are looked up, so a hidden field tells nothing here either.
 */
export async function refNames(prisma: PrismaService, setup: Setup, companyId: string, answers: Answers[]): Promise<Map<string, Ref>> {
  const ids = (type: (typeof REF_TYPES)[number]) => [...new Set(refFields(setup, type).flatMap((field) => answers.flatMap((one) => (typeof one[field.key] === 'string' ? [one[field.key] as string] : []))))];
  const [people, products, files] = [ids('person'), ids('product'), ids('file')];
  const names = new Map<string, Ref>();
  if (people.length > 0) {
    for (const one of await prisma.user.findMany({ where: { id: { in: people } }, select: { id: true, name: true, email: true } })) names.set(one.id, { name: one.name || one.email });
  }
  if (products.length > 0) {
    for (const one of await prisma.product.findMany({ where: { id: { in: products }, companyId }, select: { id: true, productCode: true, description: true } })) names.set(one.id, { name: `${one.productCode} · ${one.description}` });
  }
  if (files.length > 0) {
    for (const one of await prisma.recordAttachment.findMany({ where: { id: { in: files }, companyId, deletedAt: null, comment: { deletedAt: null } }, select: { id: true, fileName: true, commentId: true } })) names.set(one.id, { name: one.fileName, commentId: one.commentId });
  }
  return names;
}

/** The same, by field key, for one lead's screen. */
export async function refsOf(prisma: PrismaService, setup: Setup, companyId: string, answers: Answers): Promise<Record<string, Ref>> {
  const names = await refNames(prisma, setup, companyId, [answers]);
  return Object.fromEntries(setup.fields.flatMap((field) => {
    const found = (REF_TYPES as readonly string[]).includes(field.type) ? names.get(String(answers[field.key])) : undefined;
    return found ? [[field.key, found]] : [];
  }));
}
