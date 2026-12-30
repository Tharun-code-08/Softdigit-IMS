import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { rolePermissionsKey } from '../src/common/auth/role-permissions';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';

const SQL = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '20270803020000_grant_crm_permissions', 'migration.sql'), 'utf8');
const SALES = ['crm_lead:read', 'crm_lead:write', 'crm_lead:convert', 'crm_lead:quote'];

/** Existing workspaces get the CRM rights by a migration, because an edited role list replaces the shared one (#1091). */
describe('who gets the CRM rights in an existing workspace (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(120_000);
  beforeAll(async () => { if (E2E_DB_ENABLED) { app = await createE2eApp(); prisma = app.get(PrismaService); } });
  afterAll(async () => { if (app) await app.close(); });

  it('adds them to an edited Sales list once, and to no other role', async () => {
    if (!E2E_DB_ENABLED) return;
    const key = rolePermissionsKey(randomUUID());
    await prisma.systemSetting.create({ data: { key, value: { SALES: ['shop:read', 'crm_lead:read'], VIEWER: ['shop:read'] } } });
    const run = async () => { for (const statement of SQL.split(/;\s*\n/).filter((one) => /\bUPDATE\b/.test(one))) await prisma.$executeRawUnsafe(statement); };
    await run();
    await run();
    const { value } = await prisma.systemSetting.findUniqueOrThrow({ where: { key } });
    const lists = value as Record<string, string[]>;
    expect([...lists.SALES].sort()).toEqual(['shop:read', ...SALES].sort());
    expect(lists.VIEWER).toEqual(['shop:read']);
    await prisma.systemSetting.delete({ where: { key } });
    const roles = new Map((await prisma.role.findMany({ select: { name: true, permissions: true } })).map((one) => [one.name as string, (one.permissions as string[]).filter((each) => each.startsWith('crm_'))]));
    expect(roles.get('OWNER')).toHaveLength(9);
    expect(roles.get('ADMIN')).toHaveLength(9);
    expect([...roles.get('SALES')!].sort()).toEqual([...SALES].sort());
    for (const role of ['VIEWER', 'INVENTORY_MANAGER', 'ACCOUNTANT', 'STAFF', 'EMPLOYEE']) expect(roles.get(role)).toEqual([]);
  });
});
