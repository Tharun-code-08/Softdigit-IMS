import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ExtensionRecord, ExtensionStatus, Prisma } from '@prisma/client';
import { resolveCustomFieldWrite } from '../../common/config/custom-field-values';
import type { CustomFieldSnapshot } from '../../common/config/custom-fields';
import { SIDEBAR_SECTIONS, SidebarSectionId } from '../../common/config/module-registry';
import type { RequestUser } from '../../common/types/request-user';
import { PrismaService } from '../../prisma/prisma.service';
import { heldExtensionPermissions } from './extension-access';
import { ExtensionContextService } from './extension-context.service';
import { ExtensionRecordInvalidException, ExtensionStateException, ExtensionUnavailableException } from './extension-errors';
import type { ExtensionAction } from './manifest/extension-catalog';
import type { ExtensionEntity, ExtensionField, ExtensionManifest, ExtensionWorkflow } from './manifest/extension-manifest.schema';

/** A sidebar link contributed by an extension, in the shape `/me/config` sends. */
export type ExtensionSidebarLink = { key: string; label: string; path: string; icon: string; locked: false };

type Active = { tenantExtensionId: string; manifest: ExtensionManifest };
type Resolved = Active & { entity: ExtensionEntity; workflow: ExtensionWorkflow | null; held: Set<string> };

export const MAX_RECORDS_PAGE = 100;

/** The web route of an extension screen. */
export const extensionScreenPath = (extensionId: string, screenKey: string) => `/extensions/${extensionId}/${screenKey}`;

/** Entity fields in the custom-field shape, so record values reuse the custom-field value validator. */
function asCustomFields(fields: ExtensionField[]): CustomFieldSnapshot[] {
  return fields.map((field, sortOrder) => ({
    fieldKey: field.key,
    label: field.label,
    fieldType: field.type,
    ...(field.options ? { options: field.options } : {}),
    ...(field.validation ? { validation: field.validation } : {}),
    required: field.required ?? false,
    ...(field.defaultValue !== undefined ? { defaultValue: field.defaultValue } : {}),
    searchable: false,
    // Field access follows the entity's extension permissions, checked before any write.
    readRoles: [],
    writeRoles: [],
    sortOrder,
  }));
}

/**
 * What enabled extensions do at runtime (#196): sidebar links, screen definitions,
 * and records of their entities moved through their workflows. Every operation is
 * one of the catalogued actions, must be declared by the manifest, and needs the
 * user's own permissions (an extension permission is only held by users who hold
 * its system permissions). Data is read and written in the request's tenant
 * context, so RLS applies; nothing here touches stock, ledgers or configuration.
 */
@Injectable()
export class ExtensionRuntimeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly context: ExtensionContextService,
  ) {}

  /** Enabled extensions whose required modules this company can use right now. */
  private async active(extensionId?: string): Promise<Active[]> {
    const rows = await this.prisma.tenantExtension.findMany({
      where: { companyId: this.context.companyId(), status: ExtensionStatus.ENABLED, ...(extensionId ? { extensionId } : {}) },
      select: { id: true, activeVersion: { select: { manifest: true } } },
      orderBy: { name: 'asc' },
    });
    if (!rows.length) return [];
    const modules = await this.context.moduleAvailability();
    return rows
      .filter((row) => row.activeVersion)
      .map((row) => ({ tenantExtensionId: row.id, manifest: row.activeVersion!.manifest as unknown as ExtensionManifest }))
      .filter(({ manifest }) => manifest.requiredModules.every((key) => modules[key]?.enabled));
  }

  private async resolve(user: RequestUser, extensionId: string, entityKey: string): Promise<Resolved> {
    const [active] = await this.active(extensionId);
    // Not installed, disabled and unavailable all look the same to a tenant user.
    if (!active) throw new ExtensionUnavailableException(`The extension "${extensionId}" is not available`);
    const entity = (active.manifest.entities ?? []).find((e) => e.key === entityKey);
    if (!entity) throw new NotFoundException(`"${entityKey}" is not an entity of ${extensionId}`);
    const held = heldExtensionPermissions(active.manifest, new Set(user.permissions));
    if (!held.has(entity.readPermission)) throw new ForbiddenException('Missing permission');
    const workflow = (active.manifest.workflows ?? []).find((w) => w.key === entity.workflow) ?? null;
    return { ...active, entity, workflow, held };
  }

  /** The manifest must declare `action` on a screen of the entity, and the user must hold its permission. */
  private authorize(r: Resolved, action: ExtensionAction, transitionKey?: string) {
    const declared = (r.manifest.screens ?? []).some(
      (screen) => screen.entity === r.entity.key && (screen.actions ?? []).some((a) => a.action === action && (transitionKey === undefined || a.transition === transitionKey)),
    );
    if (!declared) throw new ForbiddenException(`${action} is not an action of ${r.entity.key}`);
    const permission =
      action === 'record.transition'
        ? (r.workflow?.transitions.find((t) => t.key === transitionKey)?.permission ?? r.entity.writePermission)
        : r.entity.writePermission;
    if (!r.held.has(permission)) throw new ForbiddenException('Missing permission');
  }

  private present(r: Resolved, record: ExtensionRecord) {
    const data = (record.data ?? {}) as Record<string, unknown>;
    const title = data[r.entity.titleField];
    return {
      id: record.id,
      entity: record.entityKey,
      title: title === undefined || title === null ? null : String(title),
      data,
      state: record.state,
      stateLabel: record.state ? (r.workflow?.states.find((s) => s.key === record.state)?.label ?? record.state) : null,
      revision: record.revision,
      createdAt: record.createdAt,
      createdBy: record.createdBy,
      updatedAt: record.updatedAt,
      updatedBy: record.updatedBy,
    };
  }

  private async findRecord(r: Resolved, id: string) {
    const record = await this.prisma.extensionRecord.findFirst({
      where: { id, companyId: this.context.companyId(), tenantExtensionId: r.tenantExtensionId, entityKey: r.entity.key },
    });
    if (!record) throw new NotFoundException('Record not found');
    return record;
  }

  private values(r: Resolved, submitted: unknown, stored: unknown, mode: 'create' | 'update', role: string) {
    const { issues, values } = resolveCustomFieldWrite({ fields: asCustomFields(r.entity.fields), role, submitted, stored, mode });
    if (issues.length) throw new ExtensionRecordInvalidException(issues.map((i) => ({ path: i.path.replace(/^customFields/, 'data'), message: i.message })));
    return values ?? (stored as Record<string, unknown>) ?? {};
  }

  // ─── Navigation and screens ───────────────────────────────────────────────

  /** Sidebar links for this user, per section, from every available extension. */
  async sidebarLinks(user: RequestUser): Promise<{ section: SidebarSectionId; link: ExtensionSidebarLink }[]> {
    const out: { section: SidebarSectionId; link: ExtensionSidebarLink }[] = [];
    const permissions = new Set(user.permissions);
    for (const { manifest } of await this.active()) {
      const held = heldExtensionPermissions(manifest, permissions);
      for (const menu of manifest.menus ?? []) {
        const screen = (manifest.screens ?? []).find((s) => s.key === menu.screen);
        const entity = (manifest.entities ?? []).find((e) => e.key === screen?.entity);
        if (!screen || !entity) continue;
        // A link the user could open but not use would only lead to a 403.
        if (!held.has(menu.permission ?? entity.readPermission) || !held.has(entity.readPermission)) continue;
        if (!SIDEBAR_SECTIONS.some((s) => s.id === menu.section)) continue;
        out.push({
          section: menu.section as SidebarSectionId,
          link: { key: `ext:${manifest.id}:${menu.key}`, label: menu.label, path: extensionScreenPath(manifest.id, screen.key), icon: menu.icon, locked: false },
        });
      }
    }
    return out;
  }

  /** One screen as the web renderer needs it, with only the actions this user may run. */
  async screen(user: RequestUser, extensionId: string, screenKey: string) {
    const [active] = await this.active(extensionId);
    if (!active) throw new ExtensionUnavailableException(`The extension "${extensionId}" is not available`);
    const screen = (active.manifest.screens ?? []).find((s) => s.key === screenKey);
    if (!screen) throw new NotFoundException(`"${screenKey}" is not a screen of ${extensionId}`);
    const r = await this.resolve(user, extensionId, screen.entity);
    const canWrite = r.held.has(r.entity.writePermission);
    const actions = (screen.actions ?? []).filter((action) => {
      if (action.action === 'screen.open') {
        const target = (r.manifest.screens ?? []).find((s) => s.key === action.target);
        // Opening a form is only useful to someone who can save it.
        return target?.type !== 'form' || canWrite;
      }
      if (action.action === 'record.transition') {
        const t = r.workflow?.transitions.find((x) => x.key === action.transition);
        return !!t && r.held.has(t.permission ?? r.entity.writePermission);
      }
      return canWrite;
    });
    const transitions = (r.workflow?.transitions ?? []).map((t) => ({ key: t.key, label: t.label, from: t.from, to: t.to }));
    return {
      extension: { id: r.manifest.id, name: r.manifest.name, version: r.manifest.version },
      screen: { ...screen, actions },
      entity: { key: r.entity.key, label: r.entity.label, pluralLabel: r.entity.pluralLabel, titleField: r.entity.titleField, description: r.entity.description ?? null },
      fields: asCustomFields(r.entity.fields).map(({ readRoles: _r, writeRoles: _w, ...field }, i) => ({
        ...field,
        helpText: r.entity.fields[i].helpText ?? null,
        writable: canWrite,
      })),
      workflow: r.workflow ? { key: r.workflow.key, label: r.workflow.label, initialState: r.workflow.initialState, states: r.workflow.states, transitions } : null,
      screens: (r.manifest.screens ?? []).filter((s) => s.entity === r.entity.key).map((s) => ({ key: s.key, type: s.type, title: s.title })),
      canWrite,
    };
  }

  // ─── Records ──────────────────────────────────────────────────────────────

  async listRecords(user: RequestUser, extensionId: string, entityKey: string, query: { take?: number; cursor?: string; state?: string }) {
    const r = await this.resolve(user, extensionId, entityKey);
    const take = Math.min(Math.max(query.take ?? 50, 1), MAX_RECORDS_PAGE);
    const rows = await this.prisma.extensionRecord.findMany({
      where: { companyId: this.context.companyId(), tenantExtensionId: r.tenantExtensionId, entityKey: r.entity.key, ...(query.state ? { state: query.state } : {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const page = rows.slice(0, take);
    return { items: page.map((row) => this.present(r, row)), nextCursor: rows.length > take ? page[page.length - 1].id : null };
  }

  async getRecord(user: RequestUser, extensionId: string, entityKey: string, id: string) {
    const r = await this.resolve(user, extensionId, entityKey);
    return this.present(r, await this.findRecord(r, id));
  }

  async createRecord(user: RequestUser, extensionId: string, entityKey: string, data: unknown) {
    const r = await this.resolve(user, extensionId, entityKey);
    this.authorize(r, 'record.create');
    const values = this.values(r, data ?? {}, {}, 'create', user.role);
    const record = await this.prisma.extensionRecord.create({
      data: {
        companyId: this.context.companyId(),
        tenantExtensionId: r.tenantExtensionId,
        entityKey: r.entity.key,
        data: values as Prisma.InputJsonValue,
        state: r.workflow?.initialState ?? null,
        createdBy: user.id,
        updatedBy: user.id,
      },
    });
    return this.present(r, record);
  }

  async updateRecord(user: RequestUser, extensionId: string, entityKey: string, id: string, data: unknown, revision: number) {
    const r = await this.resolve(user, extensionId, entityKey);
    this.authorize(r, 'record.update');
    const stored = await this.findRecord(r, id);
    if (r.workflow?.states.find((s) => s.key === stored.state)?.terminal) {
      throw new ExtensionStateException(`A record in state ${stored.state} can no longer be changed`, 'EXTENSION_RECORD_CLOSED');
    }
    const values = this.values(r, data ?? {}, stored.data, 'update', user.role);
    return this.present(r, await this.write(r, id, revision, { data: values as Prisma.InputJsonValue, updatedBy: user.id }));
  }

  async transition(user: RequestUser, extensionId: string, entityKey: string, id: string, transitionKey: string, revision: number) {
    const r = await this.resolve(user, extensionId, entityKey);
    const transition = r.workflow?.transitions.find((t) => t.key === transitionKey);
    if (!transition) throw new NotFoundException(`"${transitionKey}" is not a transition of ${entityKey}`);
    this.authorize(r, 'record.transition', transitionKey);
    const stored = await this.findRecord(r, id);
    if (!stored.state || !transition.from.includes(stored.state)) {
      throw new ExtensionStateException(`${transition.label} is not possible from ${stored.state ?? 'no state'}`, 'EXTENSION_INVALID_TRANSITION');
    }
    return this.present(r, await this.write(r, id, revision, { state: transition.to, updatedBy: user.id }, stored.state));
  }

  async deleteRecord(user: RequestUser, extensionId: string, entityKey: string, id: string, revision: number) {
    const r = await this.resolve(user, extensionId, entityKey);
    this.authorize(r, 'record.delete');
    await this.findRecord(r, id);
    const { count } = await this.prisma.extensionRecord.deleteMany({
      where: { id, revision, companyId: this.context.companyId(), tenantExtensionId: r.tenantExtensionId, entityKey: r.entity.key },
    });
    if (count === 0) throw new ExtensionStateException('The record was changed by someone else; reload it', 'EXTENSION_RECORD_CONFLICT');
    return { id, deleted: true };
  }

  /** Optimistic write: zero rows means someone else changed the record (or its state) first. */
  private async write(r: Resolved, id: string, revision: number, data: Prisma.ExtensionRecordUpdateManyMutationInput, expectedState?: string) {
    const { count } = await this.prisma.extensionRecord.updateMany({
      where: {
        id,
        revision,
        companyId: this.context.companyId(),
        tenantExtensionId: r.tenantExtensionId,
        entityKey: r.entity.key,
        ...(expectedState !== undefined ? { state: expectedState } : {}),
      },
      data: { ...data, revision: { increment: 1 } },
    });
    if (count === 0) throw new ExtensionStateException('The record was changed by someone else; reload it', 'EXTENSION_RECORD_CONFLICT');
    return this.findRecord(r, id);
  }
}
