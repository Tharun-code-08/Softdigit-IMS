import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

/** B2.2: checks shared by customers, sales orders, invoices and the tree service. */
export type CrmNodeKind = 'customerGroup' | 'territory' | 'salesPerson';

const LABEL: Record<CrmNodeKind, string> = { customerGroup: 'customer group', territory: 'territory', salesPerson: 'sales person' };
const FOLDERS: Record<CrmNodeKind, string> = { customerGroup: 'groups', territory: 'territories', salesPerson: 'team members' };

type Db = Pick<Prisma.TransactionClient, 'customerGroup' | 'territory' | 'salesPerson'>;
type Row = { id: string; name: string; isGroup: boolean; isActive: boolean } | null;
const find = (db: Db, kind: CrmNodeKind, where: object): Promise<Row> =>
  (db[kind] as unknown as { findFirst(args: unknown): Promise<Row> }).findFirst({ where, select: { id: true, name: true, isGroup: true, isActive: true } });

/**
 * The node a customer or document may name: the company's, active and not a folder. Undefined
 * (leave it) and null (clear it) pass through.
 */
export async function assignableNode(db: Db, companyId: string, kind: CrmNodeKind, id: string | null | undefined): Promise<string | null | undefined> {
  if (id === undefined || id === null) return id;
  const node = await find(db, kind, { id, companyId });
  if (!node) throw new BadRequestException(`The ${LABEL[kind]} must belong to this company`);
  if (node.isGroup) throw new BadRequestException(`“${node.name}” holds other ${FOLDERS[kind]}; choose one inside it`);
  if (!node.isActive) throw new BadRequestException(`The ${LABEL[kind]} “${node.name}” is switched off`);
  return node.id;
}

/** The company's default customer group or territory, when it has an active one that takes customers. */
export async function defaultNodeId(db: Db, companyId: string, kind: 'customerGroup' | 'territory'): Promise<string | null> {
  return (await find(db, kind, { companyId, isDefault: true, isActive: true, isGroup: false }))?.id ?? null;
}
