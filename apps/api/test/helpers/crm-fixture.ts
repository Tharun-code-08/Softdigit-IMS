import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import request = require('supertest');
import { TenantContext } from '../../src/common/tenant/tenant-context';
import type { CrmSetup } from '../../src/modules/crm/setup/crm-setup.schema';
import { CrmSetupService } from '../../src/modules/crm/setup/crm-setup.service';
import { AuthService } from '../../src/modules/auth/auth.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { unwrap } from './e2e-http';
import { setModule } from './module-config';
import { seedWorkflowMasterData, type WorkflowContext } from './workflow-fixture';

export type Json = Record<string, any>;
export type Person = { id: string; name: string; token: string };
type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';

/** A company with the CRM on, two shops, and the ways to sign in as others and to call the API. */
export async function crmCompany(app: INestApplication) {
  const prisma = app.get(PrismaService);
  const owner: WorkflowContext = await seedWorkflowMasterData(app);
  await setModule(app, owner, 'crm', true);
  const tag = randomUUID().slice(0, 8);
  const second = await prisma.shop.create({ data: { shopNumber: `B-${tag}`, shopName: `Second ${tag}`, address: 'x', contactPerson: 'x', mobile: '+919000000001', email: `b-${tag}@e2e.local`, companyId: owner.companyId, isActive: true } });
  // The owner's sign-in from before the second shop does not know it yet.
  const signIn = async (userId: string) => (await app.get(AuthService, { strict: false }).issueSessionForUser(userId)).accessToken;
  const send = (token: string, method: Method, path: string) => request(app.getHttpServer())[method](`/api/v1${path}`).set('Authorization', `Bearer ${token}`);
  async function call(token: string, method: Method, path: string, status: number, body?: Json): Promise<any> {
    const res = await (body ? send(token, method, path).send(body) : send(token, method, path));
    expect({ path, status: res.status, body: res.body }).toMatchObject({ path, status });
    return status < 400 ? unwrap<any>(res.body) : (res.body.error ?? res.body);
  }
  const token = await signIn(owner.user.id);
  async function person(name: string, shopId = owner.shopId, role: RoleName = RoleName.SALES): Promise<Person> {
    const { id } = await call(token, 'post', '/users', 201, { name, email: `${name.toLowerCase()}-${randomUUID().slice(0, 8)}@e2e.local`, password: 'Chosen-by-others-1', roleId: role, shopId });
    return { id, name, token: await signIn(id) };
  }
  const lead = (as: string, more: Json = {}) => call(as, 'post', '/crm/leads', 201, { name: 'Ravi Kumar', phone: `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`, need: '20 chairs', sourceKey: 'walk_in', owner: 'me', shopId: owner.shopId, ...more });
  /** Publishes the live setup with these parts changed, as SoftDigit does in Control Center. */
  const publish = (change: Partial<CrmSetup>) =>
    TenantContext.run({ companyId: owner.companyId, inRLSTx: false, systemAccess: false }, async () => {
      const setups = app.get(CrmSetupService, { strict: false });
      const live = await setups.live(owner.companyId);
      const { draft } = await setups.saveDraft(owner.companyId, { revision: 0, basedOn: live.version }, { ...live.document, ...change }, owner.user.id);
      return (await setups.publish(owner.companyId, draft!.revision, 'Test', owner.user.id)).live;
    });
  return { prisma, owner: { ...owner, token }, shopA: owner.shopId, shopB: second.id, call, send, person, lead, publish, signIn };
}
export type CrmCompany = Awaited<ReturnType<typeof crmCompany>>;
