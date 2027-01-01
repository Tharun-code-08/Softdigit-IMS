import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { PrismaService } from '../../../prisma/prisma.service';
import { managesShop, type CrmScope } from '../access/crm-access';
import { LeadsService } from '../leads/leads.service';
import { timed } from '../report-builder/report-limits';

export type DuplicatesOf = 'people' | 'organisations';
export type Why = 'NUMBER' | 'GSTIN' | 'NAME';
type Pair = { a: string; b: string; why: Why };

const MOST = 50;
const MOST_MS = 10_000;
/** Written differently, still the same: dots, spaces and capitals do not count. */
const bare = (column: Prisma.Sql) => Prisma.sql`lower(regexp_replace(${column}, '[][[:space:].,''"&()/_-]+', '', 'g'))`;

/**
 * People and companies of one shop that are probably the same. Only for whoever manages the shop, because only they can
 * merge. Nothing is merged by itself; "Not the same" is remembered.
 */
@Injectable()
export class DuplicatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leads: LeadsService,
  ) {}

  async list(user: RequestUser, of: DuplicatesOf) {
    const { scope } = await this.leads.open(user);
    const pairs = await timed(this.prisma, MOST_MS, (tx) => tx.$queryRaw<Pair[]>(of === 'people' ? this.people(scope) : this.organisations(scope)), 'There are too many to compare just now. Try again later.');
    const ids = pairs.flatMap((one) => [one.a, one.b]);
    const rows = new Map((of === 'people' ? await this.peopleRows(ids) : await this.organisationRows(ids)).map((one) => [one.id, one]));
    return pairs.flatMap(({ a, b, why }) => (rows.has(a) && rows.has(b) ? [{ why, a: rows.get(a)!, b: rows.get(b)! }] : []));
  }

  async notSame(user: RequestUser, of: DuplicatesOf, one: string, two: string) {
    const { scope } = await this.leads.open(user);
    const where = { companyId: scope.companyId, id: { in: [one, two] } };
    const rows = of === 'people' ? await this.prisma.crmContact.findMany({ where, select: { shopId: true } }) : await this.prisma.crmOrganisation.findMany({ where, select: { shopId: true } });
    if (rows.length !== 2 || rows.some((row) => !managesShop(scope, row.shopId))) throw new NotFoundException('These two were not found');
    const [aId, bId] = [one, two].map((id) => id.toLowerCase()).sort();
    await this.prisma.crmNotSame.createMany({ data: [{ companyId: scope.companyId, aId: aId!, bId: bId!, createdById: user.id }], skipDuplicates: true });
    return { ok: true };
  }

  private shops(scope: CrmScope): Prisma.Sql {
    if (scope.company) return Prisma.sql`company_id = ${scope.companyId}::uuid`;
    if (scope.managedShopIds.length === 0) throw new ForbiddenException('Only a manager looks for duplicates');
    return Prisma.sql`company_id = ${scope.companyId}::uuid AND shop_id = ANY(${scope.managedShopIds}::uuid[])`;
  }

  /** Each reason by itself, so that the database can match by it, and stopped early: a list nobody can work through helps nobody. */
  private pairs(scope: CrmScope, rows: Prisma.Sql, reasons: { why: Why; on: Prisma.Sql }[]): Prisma.Sql {
    const each = reasons.map(({ why, on }, i) => Prisma.sql`(SELECT x.id AS a, y.id AS b, ${why}::text AS why, ${i}::int AS nth FROM c x JOIN c y ON ${on} AND x.shop_id IS NOT DISTINCT FROM y.shop_id AND x.id < y.id
      WHERE NOT EXISTS (SELECT 1 FROM crm_not_same n WHERE n.company_id = ${scope.companyId}::uuid AND n.a_id = x.id AND n.b_id = y.id) LIMIT ${MOST * 2})`);
    return Prisma.sql`WITH c AS MATERIALIZED (${rows}), found AS (${Prisma.join(each, ' UNION ALL ')}), best AS (SELECT DISTINCT ON (a, b) a, b, why, nth FROM found ORDER BY a, b, nth) SELECT a, b, why FROM best ORDER BY nth, a, b LIMIT ${MOST}`;
  }

  private people(scope: CrmScope): Prisma.Sql {
    const rows = Prisma.sql`SELECT id, shop_id, person_id, ${bare(Prisma.sql`name`)} AS n, nullif(lower(trim(coalesce(city, ''))), '') AS t, CASE WHEN length(phone_digits) >= 10 THEN right(phone_digits, 10) END AS p FROM crm_contacts WHERE ${this.shops(scope)}`;
    return this.pairs(scope, rows, [
      { why: 'NUMBER', on: Prisma.sql`x.person_id = y.person_id` },
      { why: 'NUMBER', on: Prisma.sql`x.p = y.p AND x.person_id <> y.person_id` },
      { why: 'NAME', on: Prisma.sql`x.n = y.n AND x.n <> '' AND x.t = y.t` },
    ]);
  }

  private organisations(scope: CrmScope): Prisma.Sql {
    const short = Prisma.sql`regexp_replace(name, '\\m(pvt|private|ltd|limited|llp)\\M', '', 'gi')`;
    const rows = Prisma.sql`SELECT id, shop_id, ${bare(short)} AS n, nullif(lower(trim(coalesce(city, ''))), '') AS t, nullif(upper(trim(coalesce(gstin, ''))), '') AS g FROM crm_organisations WHERE ${this.shops(scope)}`;
    return this.pairs(scope, rows, [
      { why: 'GSTIN', on: Prisma.sql`x.g = y.g` },
      { why: 'NAME', on: Prisma.sql`x.n = y.n AND x.n <> '' AND (x.t = y.t OR x.t IS NULL OR y.t IS NULL)` },
    ]);
  }

  private async peopleRows(ids: string[]) {
    const rows = await this.prisma.crmContact.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, phone: true, email: true, city: true, customerId: true, organisation: { select: { name: true } }, shop: { select: { id: true, shopName: true } }, _count: { select: { leads: { where: { deletedAt: null } } } } } });
    return rows.map((row) => ({ id: row.id, name: row.name, phone: row.phone, email: row.email, city: row.city, organisation: row.organisation?.name ?? null, isCustomer: row.customerId !== null, shop: row.shop && { id: row.shop.id, name: row.shop.shopName }, leads: row._count.leads }));
  }

  private async organisationRows(ids: string[]) {
    const rows = await this.prisma.crmOrganisation.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, gstin: true, city: true, shop: { select: { id: true, shopName: true } }, _count: { select: { contacts: true } } } });
    return rows.map((row) => ({ id: row.id, name: row.name, gstin: row.gstin, city: row.city, shop: row.shop && { id: row.shop.id, name: row.shop.shopName }, people: row._count.contacts }));
  }
}
