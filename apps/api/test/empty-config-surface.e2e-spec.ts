import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { resolveRolePermissions } from '../src/common/auth/role-permissions';
import { MODULE_KEYS, MODULE_REGISTRY } from '../src/common/config/module-registry';
import type { MeConfigResponse } from '../src/modules/me-config/me-config.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type BaselineLink = {
  label: string;
  path: string;
  icon: string;
  permission?: string;
  requireOrgAdmin?: boolean;
  requirePlatformAdmin?: boolean;
};
type BaselineSection = { id: string; title: string; links: BaselineLink[] };

/** The web app's hard-coded sidebar at the last commit before the config project. */
const BASELINE: { sections: BaselineSection[] } = JSON.parse(
  readFileSync(join(__dirname, 'fixtures', 'empty-config-baseline-sidebar.json'), 'utf8'),
);

/** Added since: Accounting is on by default from 2026-12-12, listed before Operations. */
const ACCOUNTING: BaselineSection = { id: 'accounting', title: 'Accounting', links: [{ label: 'Accounting', path: '/accounting', icon: 'accounting', permission: 'accounting:read' }] };
// Added since: the HR employees master (#HR) lists people under Catalog & contacts, behind its own permission.
const masterDataSections: BaselineSection[] = BASELINE.sections.flatMap((section) => {
  if (section.id === 'master-data') {
    return [{ ...section, links: [...section.links, { label: 'Employees', path: '/employees', icon: 'employees', permission: 'employee:read' }] }];
  }
  // The CRM is on by default from 2027-01-01; its leads stand first under sales.
  if (section.id === 'sales-finance') return [{ ...section, links: [{ label: 'Leads', path: '/crm/leads', icon: 'leads', permission: 'crm_lead:read' }, ...section.links] }];
  if (section.id === 'operations') return [ACCOUNTING, section];
  return [section];
});
const SECTIONS = masterDataSections;

/**
 * What the pre-project web app showed this user, plus Accounting, Employees and the CRM. Platform Admin is
 * left out because it is not a tenant module: the web app still adds it itself.
 */
const baselineSidebarFor = (isOrgAdmin: boolean, permissions: ReadonlySet<string>) =>
  SECTIONS
    .map((section) => ({
      id: section.id,
      title: section.title,
      links: section.links
        .filter((link) => !link.requirePlatformAdmin)
        .filter((link) => !link.requireOrgAdmin || isOrgAdmin)
        .filter((link) => !link.permission || isOrgAdmin || permissions.has(link.permission))
        .map(({ label, path }) => ({ label, path })),
    }))
    .filter((section) => section.links.length > 0);

const sidebarOf = (config: MeConfigResponse) =>
  config.sidebar.map((section) => ({
    id: section.id,
    title: section.title,
    links: section.children.map(({ label, path }) => ({ label, path })),
  }));

describe('Empty-config surface: sidebar and forms match the pre-project app (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ctx: WorkflowContext;
  let ownerConfig: MeConfigResponse;

  const configFor = async (token: string) =>
    unwrap<MeConfigResponse>((await authed(app, token).get('/api/v1/me/config').expect(200)).body);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    ctx = await seedWorkflowMasterData(app);
    ownerConfig = await configFor(ctx.token);
  });

  afterAll(async () => {
    if (!E2E_DB_ENABLED) return;
    await app.close();
  });

  it('the company really has no config of any kind', async () => {
    if (!E2E_DB_ENABLED) return;
    const where = { companyId: ctx.companyId };
    expect(await prisma.tenantModuleConfig.count({ where })).toBe(0);
    expect(await prisma.configVersion.count({ where })).toBe(0);
    expect(await prisma.customFieldDefinition.count({ where })).toBe(0);
    expect(ownerConfig.version).toBe(0);
  });

  it('an owner sees the sidebar the web app used to hard-code', () => {
    if (!E2E_DB_ENABLED) return;
    expect(sidebarOf(ownerConfig)).toEqual(baselineSidebarFor(true, new Set()));
    expect(ownerConfig.sidebar.flatMap((s) => s.children).every((link) => !link.locked)).toBe(true);
  });

  for (const role of [RoleName.INVENTORY_MANAGER, RoleName.SALES, RoleName.WAREHOUSE_STAFF, RoleName.VIEWER]) {
    it(`a ${role} sees the same sidebar as before, filtered by their permissions`, async () => {
      if (!E2E_DB_ENABLED) return;
      const roleRow = await prisma.role.findFirstOrThrow({ where: { name: role } });
      const tag = randomUUID().slice(0, 8);
      const email = `${role.toLowerCase()}-${tag}@e2e.local`;
      const password = 'E2eEmptyConfig@123';
      await prisma.user.create({
        data: {
          name: `${role} ${tag}`,
          email,
          passwordHash: await bcrypt.hash(password, 4),
          roleId: roleRow.id,
          shopId: ctx.shopId,
        },
      });
      const permissions = new Set(await resolveRolePermissions(prisma, ctx.companyId, roleRow));
      const config = await configFor((await login(app, email, password)).accessToken);
      expect(sidebarOf(config)).toEqual(baselineSidebarFor(false, permissions));
    });
  }

  it('every module keeps its registry name and defaults, and only opt-in modules are blocked by config', () => {
    if (!E2E_DB_ENABLED) return;
    // Opt-in modules (defaultEnabled: false, e.g. accounting) were added after the
    // baseline, so a company with no config has them off. Every module the
    // pre-project app had must stay on.
    const baselinePaths = new Set(BASELINE.sections.flatMap((section) => section.links.map((link) => link.path)));
    for (const key of MODULE_KEYS) {
      const mod = ownerConfig.modules[key];
      const optIn = MODULE_REGISTRY[key].defaultEnabled === false;
      expect({ key, label: mod.label, blockedBy: mod.blockedBy === 'config', inBaseline: optIn && baselinePaths.has(MODULE_REGISTRY[key].sidebarPath) }).toEqual({
        key,
        label: MODULE_REGISTRY[key].label,
        blockedBy: optIn,
        inBaseline: false,
      });
    }
  });

  it('forms gain no extra required, hidden or custom fields', () => {
    if (!E2E_DB_ENABLED) return;
    for (const key of MODULE_KEYS) {
      const { mandatoryFields, hiddenFields, customFields } = ownerConfig.modules[key].config;
      expect({ key, mandatoryFields, hiddenFields, customFields: customFields ?? [] }).toEqual({
        key,
        mandatoryFields: [],
        hiddenFields: [],
        customFields: [],
      });
    }
  });
});
