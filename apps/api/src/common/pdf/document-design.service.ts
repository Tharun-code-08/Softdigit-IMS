import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import type { RequestUser } from '../types/request-user';
import { assertShopScope } from '../utils/shop-scope';
import { defaultDesign, documentKinds, parseDesign, type DocumentDesign } from './document-design';
import { AsyncLocalStorage } from 'node:async_hooks';

type Version = { version: number; design: DocumentDesign; actorId: string; createdAt: string };
type State = { draft: DocumentDesign; versions: Version[]; active: number | null };
const empty = (): State => ({ draft: { ...defaultDesign }, versions: [], active: null });

@Injectable()
export class DocumentDesignService {
  private readonly previews = new AsyncLocalStorage<{ kind: string; design: DocumentDesign }>();
  constructor(private readonly prisma: PrismaService) {}
  get isPreview() { return Boolean(this.previews.getStore()); }
  async preview<T>(user: RequestUser, kind: string, design: unknown, render: () => Promise<T>) {
    await this.scope(user, kind);
    return this.previews.run({ kind, design: parseDesign(design) }, render);
  }

  private async scope(user: RequestUser, kind: string, shopId?: string) {
    if (!user.companyId || !['OWNER', 'ADMIN'].includes(user.role)) throw new ForbiddenException('Tenant administrator required');
    if (!documentKinds.includes(kind as typeof documentKinds[number])) throw new BadRequestException('Unsupported document kind');
    if (shopId) {
      assertShopScope(user, shopId);
      if (!await this.prisma.shop.findFirst({ where: { id: shopId, companyId: user.companyId } })) throw new ForbiddenException('Unknown branch');
    }
    return { companyId: user.companyId, key: `document-design:${kind}:${shopId ?? 'company'}` };
  }

  async read(user: RequestUser, kind: string, shopId?: string): Promise<State> {
    const scope = await this.scope(user, kind, shopId);
    const row = await this.prisma.companySetting.findUnique({ where: { companyId_key: scope } });
    return row ? JSON.parse(row.value) as State : empty();
  }

  async change(user: RequestUser, kind: string, action: 'draft' | 'publish' | 'rollback', input: unknown, shopId?: string) {
    const scope = await this.scope(user, kind, shopId);
    const design = action === 'draft' ? parseDesign(input) : null;
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${scope.companyId + scope.key}, 0))`;
      const row = await tx.companySetting.findUnique({ where: { companyId_key: scope } });
      const state: State = row ? JSON.parse(row.value) as State : empty();
      if (action === 'draft') state.draft = design!;
      if (action === 'publish') {
        const version = state.versions.length + 1;
        if (version > 500) throw new BadRequestException('Template version limit reached');
        state.versions.push({ version, design: parseDesign(state.draft), actorId: user.id, createdAt: new Date().toISOString() });
        state.active = version;
      }
      if (action === 'rollback') {
        const version = typeof input === 'object' && input !== null && 'version' in input ? input.version : null;
        if (!state.versions.some((entry) => entry.version === version)) throw new NotFoundException('Published version not found');
        state.active = version as number;
      }
      await tx.companySetting.upsert({ where: { companyId_key: scope }, create: { ...scope, value: JSON.stringify(state) }, update: { value: JSON.stringify(state) } });
      return state;
    });
  }

  /** Pin the selected immutable version on first render, including the no-template case. */
  async forDocument(companyId: string, shopId: string, kind: string, id: string): Promise<DocumentDesign | null> {
    const preview = this.previews.getStore();
    if (preview?.kind === kind) return preview.design;
    return this.prisma.$transaction(async (tx) => {
      const key = `document-design:binding:${kind}:${id}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${companyId + key}, 0))`;
      const bound = await tx.companySetting.findUnique({ where: { companyId_key: { companyId, key } } });
      if (bound) return (JSON.parse(bound.value) as { design: DocumentDesign | null }).design;
      let selected: Version | undefined;
      for (const scope of [shopId, 'company']) {
        const row = await tx.companySetting.findUnique({ where: { companyId_key: { companyId, key: `document-design:${kind}:${scope}` } } });
        if (row) {
          const state = JSON.parse(row.value) as State;
          selected = state.versions.find((entry) => entry.version === state.active);
          if (selected) break;
        }
      }
      await tx.companySetting.create({ data: { companyId, key, value: JSON.stringify({ design: selected?.design ?? null, version: selected?.version ?? null }) } });
      return selected?.design ?? null;
    });
  }
}
