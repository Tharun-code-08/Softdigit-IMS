import { ForbiddenException, Injectable, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { PrismaService } from '../../prisma/prisma.service';
import { ConfigResolverService } from '../../common/config/config-resolver.service';
import { DEFAULT_DASHBOARD_LAYOUT, parseDashboardLayout, visibleWidgets, type DashboardLayout } from './dashboard-layout';
import { holdsPermission } from '../../common/auth/permission-catalog';

const KEY = 'dashboard-layout-v1';
const USER_SCOPE = 'dashboard';
const TTL = 30_000;
type Stored = { version: number; draft: DashboardLayout; published: DashboardLayout; history: Array<{ version: number; layout: DashboardLayout; publishedAt: string; actorId: string }> };

@Injectable()
export class DashboardLayoutService {
  private cache = new Map<string, { expires: number; value: Stored }>();
  constructor(private readonly prisma: PrismaService, private readonly config: ConfigResolverService) {}

  /** The dashboard builder is an Admin settings page (B1/S8b): settings:write. */
  private requireAdmin(user: RequestUser) { if (!user.companyId || !holdsPermission(user.permissions ?? [], 'settings:write')) throw new ForbiddenException('You need the settings:write permission'); return user.companyId; }
  private async stored(companyId: string): Promise<Stored> {
    const cached = this.cache.get(companyId); if (cached && cached.expires > Date.now()) return cached.value;
    const row = await this.prisma.companySetting.findUnique({ where: { companyId_key: { companyId, key: KEY } } });
    const value: Stored = row ? JSON.parse(row.value) : { version: 0, draft: DEFAULT_DASHBOARD_LAYOUT, published: DEFAULT_DASHBOARD_LAYOUT, history: [] };
    this.cache.set(companyId, { expires: Date.now() + TTL, value }); return value;
  }
  async resolveForUser(user: RequestUser) {
    if (!user.companyId) return { tenantVersion: 0, layout: { widgets: [] }, preferences: {} };
    const stored = await this.stored(user.companyId);
    const pref = await this.prisma.userPreference.findUnique({ where: { companyId_userId_scope: { companyId: user.companyId, userId: user.id, scope: USER_SCOPE } } });
    const preferences = pref?.prefs && typeof pref.prefs === 'object' ? pref.prefs as { order?: unknown; pinned?: unknown } : {};
    const resolved = await this.config.resolve({ shopId: user.shopId });
    const configured = visibleWidgets(stored.published, user.permissions, resolved.modules);
    const allowed = new Set(configured.widgets.map((widget) => widget.id));
    const order = Array.isArray(preferences.order) ? preferences.order.filter((id): id is typeof configured.widgets[number]['id'] => typeof id === 'string' && allowed.has(id as typeof configured.widgets[number]['id'])) : [];
    const ids = [...order, ...configured.widgets.map((widget) => widget.id).filter((id) => !order.includes(id))];
    return { tenantVersion: stored.version, layout: { widgets: ids.map((id, position) => ({ ...configured.widgets.find((widget) => widget.id === id)!, position })) }, preferences };
  }
  async get(user: RequestUser) { const companyId = this.requireAdmin(user); const stored = await this.stored(companyId); return { ...stored, widgets: visibleWidgets(stored.published, user.permissions) }; }
  async saveDraft(user: RequestUser, input: unknown) { const companyId = this.requireAdmin(user); const layout = parseDashboardLayout(input); return this.write(companyId, user.id, (state) => ({ ...state, draft: layout })); }
  async publish(user: RequestUser) { const companyId = this.requireAdmin(user); return this.write(companyId, user.id, (state) => { const version = state.version + 1; const published = parseDashboardLayout(state.draft); return { ...state, version, published, history: [...state.history, { version, layout: published, publishedAt: new Date().toISOString(), actorId: user.id }] }; }); }
  async rollback(user: RequestUser, version: number) { const companyId = this.requireAdmin(user); return this.write(companyId, user.id, (state) => { const found = state.history.find((entry) => entry.version === version); if (!found) throw new UnprocessableEntityException('Unknown dashboard version'); return { ...state, version, published: found.layout, draft: found.layout }; }); }
  async savePreferences(user: RequestUser, input: unknown) {
    if (!user.companyId) throw new ForbiddenException('Organisation scope is required');
    const candidate = parseDashboardLayout({ widgets: Array.isArray((input as { widgets?: unknown })?.widgets) ? (input as { widgets: unknown[] }).widgets : [] });
    const allowed = new Set((await this.resolveForUser(user)).layout.widgets.map((widget) => widget.id));
    const ids = candidate.widgets.map((widget) => widget.id).filter((id) => allowed.has(id));
    await this.prisma.userPreference.upsert({ where: { companyId_userId_scope: { companyId: user.companyId, userId: user.id, scope: USER_SCOPE } }, create: { companyId: user.companyId, userId: user.id, scope: USER_SCOPE, prefs: { order: ids } as Prisma.InputJsonValue }, update: { prefs: { order: ids } as Prisma.InputJsonValue } });
    return this.resolveForUser(user);
  }
  private async write(companyId: string, actorId: string, update: (state: Stored) => Stored) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${companyId + KEY}, 0))`;
      const row = await tx.companySetting.findUnique({ where: { companyId_key: { companyId, key: KEY } } });
      const state: Stored = row ? JSON.parse(row.value) : { version: 0, draft: DEFAULT_DASHBOARD_LAYOUT, published: DEFAULT_DASHBOARD_LAYOUT, history: [] };
      const next = update(state);
      await tx.companySetting.upsert({ where: { companyId_key: { companyId, key: KEY } }, create: { companyId, key: KEY, value: JSON.stringify(next) }, update: { value: JSON.stringify(next) } });
      this.cache.delete(companyId); return next;
    });
  }
}
