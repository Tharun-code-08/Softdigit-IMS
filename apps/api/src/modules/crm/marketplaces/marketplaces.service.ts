import { randomBytes } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditAction, type CrmMarketplace, Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { assertCrmShop } from '../access/crm-access';
import type { Typed } from '../forms/form-content';
import { hashOf } from '../forms/public-forms.service';
import { LeadsService } from '../leads/leads.service';
import { inWords, type Connector, type Keys } from './connector';
import { FIRST_MS, LEAST_GAP_MS, readKeys, storedKeys } from './marketplace-fetcher.service';
import type { ConnectMarketplaceDto } from './marketplaces.dto';
import { MARKETPLACES, marketplaceOf } from './registry';

/** The shop's accounts at marketplaces (#1174): connecting them, and seeing whether they work. No key or secret is ever given back. */
@Injectable()
export class MarketplacesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leads: LeadsService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
  ) {}

  /** As with forms: of the whole company, or of the shops the person works in. */
  private async scoped(user: RequestUser) {
    const { scope } = await this.leads.open(user);
    return { scope, where: { companyId: scope.companyId, ...(scope.company ? {} : { shopId: { in: scope.shopIds } }) } satisfies Prisma.CrmMarketplaceWhereInput };
  }

  private async one(user: RequestUser, id: string): Promise<{ row: CrmMarketplace; connector: Connector }> {
    const { where } = await this.scoped(user);
    const row = await this.prisma.crmMarketplace.findFirst({ where: { ...where, id } });
    const connector = marketplaceOf(row?.marketplace);
    if (!row || !connector) throw new NotFoundException('Connection not found');
    return { row, connector };
  }

  async list(user: RequestUser) {
    const { scope, where } = await this.scoped(user);
    const rows = await this.prisma.crmMarketplace.findMany({ where, orderBy: { createdAt: 'asc' }, take: 300 });
    const sent = { companyId: scope.companyId, via: 'MARKETPLACE' as const, formId: { in: rows.map((row) => row.id) } };
    const [counts, latest] = await Promise.all([
      this.prisma.crmSubmission.groupBy({ by: ['formId', 'state'], where: sent, _count: { _all: true } }),
      this.prisma.crmSubmission.findMany({ where: sent, orderBy: [{ formId: 'asc' }, { createdAt: 'desc' }], distinct: ['formId'], select: { formId: true, createdAt: true, data: true } }),
    ]);
    const total = (id: string, state?: string) => counts.filter((one) => one.formId === id && (!state || one.state === state)).reduce((sum, one) => sum + one._count._all, 0);
    return {
      /** Where this server is reached from outside, when it differs from where the web app asks. */
      base: this.config.get<string>('PUBLIC_API_URL')?.trim().replace(/\/$/, '') || null,
      marketplaces: MARKETPLACES.map((one) => ({ key: one.key, name: one.name, sends: Boolean(one.receive), keys: (one.fetch?.keys ?? []).map(({ name, label }) => ({ name, label })) })),
      connections: rows.flatMap((row) => {
        const connector = marketplaceOf(row.marketplace);
        if (!connector) return [];
        const stopped = row.credentials !== null && row.nextFetchAt === null;
        const last = latest.find((one) => one.formId === row.id);
        return [{
          id: row.id,
          marketplace: row.marketplace,
          shopId: row.shopId,
          active: row.active,
          addressSet: row.secretHash !== null,
          keysSet: row.credentials !== null,
          /** The keys were refused: nothing is fetched until new ones are entered. */
          stopped,
          // An enquiry that was sent meanwhile does not take this away.
          problem: stopped ? inWords(connector.name, 'KEY') : row.lastError,
          /** When, and for what. Who it was stands on the lead, for those who may see it. */
          lastLead: last ? { at: last.createdAt, product: (last.data as unknown as Typed).product ?? null } : null,
          answeredAt: row.answeredAt,
          received: total(row.id),
          waiting: total(row.id, 'NEW'),
          failed: total(row.id, 'FAILED'),
        }];
      }),
    };
  }

  /** The address is shown this once; only a hash of its secret is kept. */
  async connect(user: RequestUser, dto: ConnectMarketplaceDto): Promise<{ id: string; path: string | null }> {
    const { scope } = await this.scoped(user);
    assertCrmShop(scope, dto.shopId);
    const connector = marketplaceOf(dto.marketplace)!;
    if (!connector.receive && !dto.keys) throw new BadRequestException(`Enter your keys of ${connector.name}`);
    const keys = dto.keys ? this.checked(connector, dto.keys) : null;
    if (keys) await this.assertNew(scope.companyId, dto.marketplace, keys, null);
    const publicKey = randomBytes(24).toString('base64url');
    const secret = connector.receive ? randomBytes(24).toString('base64url') : null;
    try {
      const row = await this.prisma.crmMarketplace.create({
        data: { companyId: scope.companyId, shopId: dto.shopId, marketplace: dto.marketplace, publicKey, secretHash: secret && hashOf(secret), createdById: user.id, ...(keys ? this.fetching(keys, null) : {}) },
      });
      await this.log(user, row, AuditAction.CREATE, 'connected');
      return { id: row.id, path: secret && pathOf(publicKey, secret) };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException(`This shop is connected to ${connector.name} already`);
      throw error;
    }
  }

  /** New keys, and fetching starts again with them. */
  async saveKeys(user: RequestUser, id: string, given: Record<string, unknown>) {
    const { row, connector } = await this.one(user, id);
    const keys = this.checked(connector, given);
    await this.assertNew(row.companyId, row.marketplace, keys, id);
    await this.prisma.crmMarketplace.update({ where: { id }, data: { ...this.fetching(keys, row.triedAt), fetchedTo: row.credentials ? row.fetchedTo : null } });
    await this.log(user, row, AuditAction.UPDATE, 'new keys');
    return { id };
  }

  /** Only what the marketplace sends by itself is taken from now on. */
  async removeKeys(user: RequestUser, id: string) {
    const { row, connector } = await this.one(user, id);
    if (!connector.receive) throw new BadRequestException(`${connector.name} sends nothing by itself. Disconnect it instead.`);
    await this.prisma.crmMarketplace.update({ where: { id }, data: { credentials: null, nextFetchAt: null, fetchedTo: null, failures: 0, lastError: null } });
    await this.log(user, row, AuditAction.UPDATE, 'keys removed');
    return { id };
  }

  /** A new secret address. The one before stops working. */
  async newAddress(user: RequestUser, id: string): Promise<{ path: string }> {
    const { row, connector } = await this.one(user, id);
    if (!connector.receive) throw new BadRequestException(`${connector.name} does not send to an address`);
    const secret = randomBytes(24).toString('base64url');
    await this.prisma.crmMarketplace.update({ where: { id }, data: { secretHash: hashOf(secret) } });
    await this.log(user, row, AuditAction.UPDATE, 'new address');
    return { path: pathOf(row.publicKey, secret) };
  }

  /** Going on also tries refused keys once more. What came in between is fetched, up to 7 days back. */
  async pause(user: RequestUser, id: string, active: boolean) {
    const { row } = await this.one(user, id);
    await this.prisma.crmMarketplace.update({ where: { id }, data: { active, ...(active && row.credentials ? { nextFetchAt: soon(row.triedAt), failures: 0, lastError: null } : {}) } });
    await this.log(user, row, AuditAction.UPDATE, active ? 'goes on' : 'paused');
    return { id };
  }

  /** The keys and the address are gone. Leads stay, and what was taken is still known, so connecting again repeats nothing. */
  async remove(user: RequestUser, id: string) {
    const { row } = await this.one(user, id);
    await this.prisma.crmMarketplace.delete({ where: { id } });
    await this.log(user, row, AuditAction.DELETE, 'disconnected');
    return { id };
  }

  private fetching(keys: Keys, triedAt: Date | null) {
    return { credentials: storedKeys(keys), nextFetchAt: soon(triedAt), failures: 0, lastError: null };
  }

  private checked(connector: Connector, given: Record<string, unknown>): Keys {
    if (!connector.fetch) throw new BadRequestException(`${connector.name} needs no key`);
    return Object.fromEntries(
      connector.fetch.keys.map(({ name, label, pattern }) => {
        const value = typeof given[name] === 'string' ? (given[name] as string).trim() : '';
        if (!pattern.test(value)) throw new BadRequestException(`Check this again: ${label}`);
        return [name, value];
      }),
    );
  }

  /** One account in two shops would be asked twice as often as it may be, and its leads would go to either. */
  private async assertNew(companyId: string, marketplace: string, keys: Keys, mine: string | null): Promise<void> {
    const others = await this.prisma.crmMarketplace.findMany({ where: { companyId, marketplace, credentials: { not: null }, ...(mine ? { id: { not: mine } } : {}) }, select: { credentials: true } });
    if (others.some((one) => readKeys(one.credentials!)?.key === keys.key)) throw new ConflictException('This key is used by another shop of your company already');
  }

  /** Never a key: which marketplace, which shop, and what was done. */
  private log(user: RequestUser, { id, companyId, marketplace, shopId }: CrmMarketplace, action: AuditAction, what: string) {
    return this.audit.log({ companyId, userId: user.id, action, entityType: 'CrmMarketplace', entityId: id, newValues: { marketplace, shopId, what } });
  }
}

const pathOf = (publicKey: string, secret: string) => `/api/v1/public/crm/marketplaces/${publicKey}/${secret}`;
/** At once, unless it was asked a moment ago. */
const soon = (triedAt: Date | null) => new Date(Math.max(Date.now(), (triedAt?.getTime() ?? 0) + LEAST_GAP_MS));
