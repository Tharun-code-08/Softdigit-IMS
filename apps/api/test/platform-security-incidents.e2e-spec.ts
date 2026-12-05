import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import request, { type Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com';
/** Written only in internal notes and titles: none of it may reach a customer. */
const INTERNAL = 'INTERNAL-ONLY-ROOT-CAUSE-7f3a';

/**
 * Control Center release 8: audit outcomes, security events and incident management. Covers the exit criteria:
 * privileged actions are traceable end to end (refusals and failures included), sensitive values stay out of the
 * records, the incident lifecycle and ownership work, customer updates never expose internal notes, and corrective
 * actions are tracked to completion.
 */
describe('Security Center and incident management (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantA: WorkflowContext;
  let tenantB: WorkflowContext;
  const previousAllowlist = process.env.PLATFORM_ADMIN_EMAILS;
  jest.setTimeout(300_000);
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.PLATFORM_ADMIN_EMAILS = ADMIN_EMAIL;
    process.env.MFA_REQUIRED_ROLES = '';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const config = app.get(ConfigService);
    const get = config.get.bind(config);
    jest.spyOn(config, 'get').mockImplementation(((key: string, ...rest: unknown[]) => {
      if (key === 'PLATFORM_ADMIN_MFA_REQUIRED') return 'false';
      return (get as (k: string, ...r: unknown[]) => unknown)(key, ...rest);
    }) as typeof config.get);
    tenantA = await seedWorkflowMasterData(app);
    tenantB = await seedWorkflowMasterData(app);
  });

  afterAll(async () => {
    process.env.PLATFORM_ADMIN_EMAILS = previousAllowlist;
    jest.restoreAllMocks();
    if (app) await app.close();
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const admin = async () => authed(app, (await login(app)).accessToken);
  const audits = (platformAction: string, since: Date) =>
    asSystem(() => prisma.platformAuditLog.findMany({ where: { platformAction, createdAt: { gte: since } }, orderBy: { createdAt: 'asc' } }));
  const events = (kind: string, since: Date) => asSystem(() => prisma.platformSecurityEvent.findMany({ where: { kind, occurredAt: { gte: since } } }));
  const settle = () => new Promise((r) => setTimeout(r, 300));

  it('refuses every new platform route to a tenant user and records each refusal without an address', async () => {
    if (!E2E_DB_ENABLED) return;
    const since = new Date();
    const owner = authed(app, tenantA.token);
    const id = randomUUID();
    const rid = { requestId: randomUUID() };
    const routes = [
      ['get', 'security/summary', undefined],
      ['get', 'security/events', undefined],
      ['get', 'security/retention', undefined],
      ['get', 'incidents', undefined],
      ['get', 'incidents/people', undefined],
      ['get', `incidents/${id}`, undefined],
      ['post', 'incidents', { ...rid, title: 'Mine', severity: 'SEV3', services: ['api'], scope: 'ALL' }],
      ['put', `incidents/${id}`, { ...rid, title: 'Mine', severity: 'SEV3', services: ['api'], scope: 'ALL', expectedVersion: 1 }],
      ['post', `incidents/${id}/acknowledge`, rid],
      ['post', `incidents/${id}/assign`, { ...rid, ownerId: id, expectedVersion: 1 }],
      ['post', `incidents/${id}/status`, { ...rid, status: 'RESOLVED', expectedVersion: 1 }],
      ['post', `incidents/${id}/notes`, { ...rid, body: 'x' }],
      ['post', `incidents/${id}/links`, rid],
      ['post', `incidents/${id}/updates`, { ...rid, body: 'All fixed now, thanks.', customerVisible: true }],
      ['put', `incidents/${id}/review`, { ...rid, summary: 'x'.repeat(10), rootCause: 'x'.repeat(10), contributingFactors: 'xyz', expectedVersion: 0 }],
      ['post', `incidents/${id}/actions`, { ...rid, title: 'Fix it', ownerId: id, dueOn: '2027-01-01' }],
      ['post', `incidents/${id}/actions/${id}/state`, { ...rid, done: true }],
      ['get', 'maintenance', undefined],
      ['post', 'maintenance', { ...rid, reason: 'Upgrade', title: 'Upgrade', message: 'We are upgrading things.', services: ['api'], scope: 'ALL', startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 3_600_000).toISOString() }],
      ['post', `maintenance/${id}/cancel`, { ...rid, reason: 'Not needed' }],
    ] as const;
    for (const [method, path, body] of routes) {
      const res = method === 'get' ? await owner.get(`/api/v1/platform/${path}`) : await owner[method](`/api/v1/platform/${path}`).send(body ?? {});
      expect([path, res.status]).toEqual([path, 403]);
    }
    expect(await asSystem(() => prisma.platformIncident.count({ where: { title: 'Mine', createdAt: { gte: since } } }))).toBe(0);
    await settle();
    const denied = (await events('platform_admin_denied', since)).filter((e) => e.userId === tenantA.user.id);
    expect(denied.length).toBe(routes.length);
    expect(denied.every((e) => e.detail === 'NOT_PLATFORM_ADMIN' && e.companyId === tenantA.companyId && e.path?.startsWith('/api/v1/platform/'))).toBe(true);
    expect(JSON.stringify(denied)).not.toContain(tenantA.user.email);
    // Their own service notices are open to them.
    expect((await owner.get('/api/v1/status/notices')).status).toBe(200);
  });

  it('records a failed or refused platform change with its outcome, route, status and code, without the request body', async () => {
    if (!E2E_DB_ENABLED) return;
    const since = new Date();
    const api = await admin();
    // Fails validation (pipe) and fails the service (scope with no workspaces).
    expect((await api.post('/api/v1/platform/incidents').send({ requestId: randomUUID(), title: 'x', severity: 'SEV9', services: [], scope: 'ALL' })).status).toBe(400);
    const res = await api.post('/api/v1/platform/incidents').send({ requestId: randomUUID(), title: 'Scope check', severity: 'SEV3', services: ['api'], scope: 'TENANTS', companyIds: [] });
    expect(res.status).toBe(400);
    expect((await api.post(`/api/v1/platform/maintenance/${randomUUID()}/cancel`).send({ requestId: randomUUID(), reason: 'Nothing to cancel here' })).status).toBe(404);
    await settle();
    const failed = await audits('platform_request_failed', since);
    expect(failed.map((f) => [f.entityId, f.outcome, (f.newValues as { status: number }).status])).toEqual([
      ['POST /api/v1/platform/incidents', 'failed', 400],
      ['POST /api/v1/platform/incidents', 'failed', 400],
      ['POST /api/v1/platform/maintenance/:id/cancel', 'failed', 404],
    ]);
    expect((failed[1].newValues as { code: string }).code).toBe('SCOPE_EMPTY');
    expect(failed[2].reason).toBe('Nothing to cancel here');
    expect(JSON.stringify(failed)).not.toContain('Scope check');
    // Reads are not recorded.
    await api.get(`/api/v1/platform/incidents/${randomUUID()}`);
    await settle();
    expect((await audits('platform_request_failed', since)).length).toBe(3);
  });

  it('shows security events from every source with their origin, audits a look at the raw events, and states retention', async () => {
    if (!E2E_DB_ENABLED) return;
    const since = new Date();
    const unknown = `nobody-${randomUUID().slice(0, 8)}@example.com`;
    expect((await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email: unknown, password: 'Wrong-password-1' })).status).toBe(401);
    expect((await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email: tenantA.user.email, password: 'Wrong-password-1' })).status).toBe(401);
    await settle();
    const unknownEvents = await events('sign_in_unknown_account', since);
    expect(unknownEvents.length).toBe(1);
    expect(JSON.stringify(unknownEvents)).not.toContain(unknown);
    expect(JSON.stringify(unknownEvents)).not.toContain('Wrong-password-1');

    const api = await admin();
    const summary = ok<{
      note: string;
      eventsRecordedFrom: string | null;
      deniedAdmin: { total: number; source: string; byReason: { reason: string; count: number }[] };
      signIns: { unknownAccount: number; failedByReason: { reason: string; count: number }[]; source: string };
      supportAccess: { source: string };
      rateLimits: { source: string };
    }>(await api.get('/api/v1/platform/security/summary?days=1'));
    expect(summary.note).toMatch(/not a security monitoring system/);
    expect(summary.eventsRecordedFrom).not.toBeNull();
    expect(summary.signIns.unknownAccount).toBeGreaterThanOrEqual(1);
    expect(summary.signIns.failedByReason.some((r) => r.reason === 'INVALID_PASSWORD')).toBe(true);
    expect(summary.deniedAdmin.byReason.some((r) => r.reason === 'NOT_PLATFORM_ADMIN')).toBe(true);
    for (const s of [summary.deniedAdmin, summary.signIns, summary.supportAccess, summary.rateLimits]) expect(s.source.length).toBeGreaterThan(10);
    expect(JSON.stringify(summary)).not.toContain(unknown);
    expect(JSON.stringify(summary)).not.toContain(tenantA.user.email);

    const list = ok<{ items: { kind: string; ipAddress: string | null }[] }>(await api.get('/api/v1/platform/security/events?kind=sign_in_unknown_account&days=1'));
    expect(list.items.length).toBeGreaterThanOrEqual(1);
    expect((await audits('platform_security_view', since)).length).toBe(1);
    expect((await api.get('/api/v1/platform/security/events?kind=bogus')).status).toBe(400);

    const retention = ok<{ rows: { store: string; kept: string }[] }>(await api.get('/api/v1/platform/security/retention'));
    expect(retention.rows.map((r) => r.store)).toEqual(expect.arrayContaining(['Platform audit trail', 'Support conversations', 'Security events', 'Application logs']));
    expect(retention.rows.find((r) => r.store === 'Security events')!.kept).toMatch(/90 days/);
  });

  it('runs an incident from an alert through ownership, status, customer updates, review and actions, keeping notes internal', async () => {
    if (!E2E_DB_ENABLED) return;
    const since = new Date();
    const api = await admin();
    const alert = await asSystem(() =>
      prisma.platformOpsAlert.create({ data: { key: `e2e-incident-${randomUUID()}`, rule: 'component_down', severity: 'CRITICAL', title: 'Database is down', observed: 'Query failed', firstSeenAt: new Date(Date.now() - 600_000) } }),
    );
    const people = ok<{ id: string; name: string }[]>(await api.get('/api/v1/platform/incidents/people'));
    expect(people.length).toBe(1);
    expect(JSON.stringify(people)).not.toContain('@');
    const adminId = people[0].id;

    const createBody = { requestId: randomUUID(), title: `Primary database failover ${INTERNAL}`, severity: 'SEV1', services: ['database', 'api'], scope: 'TENANTS', companyIds: [tenantA.companyId], alertId: alert.id, impactSummary: 'Some pages fail to load.' };
    const created = ok<{ id: string; number: number; replayed: boolean }>(await api.post('/api/v1/platform/incidents').send(createBody));
    const again = ok<{ id: string; replayed: boolean }>(await api.post('/api/v1/platform/incidents').send(createBody));
    expect([again.id, again.replayed]).toEqual([created.id, true]);
    const id = created.id;
    const path = `/api/v1/platform/incidents/${id}`;

    let detail = ok<{ version: number; detectedAt: string; startedAt: string; owner: { id: string }; alerts: { id: string }[]; status: string }>(await api.get(path));
    expect(detail.owner.id).toBe(adminId);
    expect(detail.alerts.map((a) => a.id)).toEqual([alert.id]);
    expect(new Date(detail.startedAt).getTime()).toBe(alert.firstSeenAt.getTime());

    ok(await api.post(`${path}/acknowledge`).send({ requestId: randomUUID() }));
    expect((await api.post(`${path}/acknowledge`).send({ requestId: randomUUID() })).status).toBe(409);
    detail = ok(await api.get(path));
    // A stale version is refused; the current one moves the status.
    expect((await api.post(`${path}/status`).send({ requestId: randomUUID(), status: 'IDENTIFIED', expectedVersion: detail.version - 1 })).status).toBe(409);
    const moved = ok<{ version: number }>(await api.post(`${path}/status`).send({ requestId: randomUUID(), status: 'IDENTIFIED', expectedVersion: detail.version, note: `Cause found: ${INTERNAL}` }));
    ok(await api.post(`${path}/notes`).send({ requestId: randomUUID(), body: `Do not share: ${INTERNAL}` }));
    ok(await api.post(`${path}/links`).send({ requestId: randomUUID(), diagnosticIds: ['req-abcdef12'] }));

    // Before any update is published, customers see nothing.
    const ownerA = authed(app, tenantA.token);
    const ownerB = authed(app, tenantB.token);
    expect(ok<{ incidents: unknown[] }>(await ownerA.get('/api/v1/status/notices')).incidents.filter((i) => (i as { id: string }).id === id)).toEqual([]);

    expect((await api.post(`${path}/updates`).send({ requestId: randomUUID(), body: 'Some pages are failing to load. We are on it.', customerVisible: false })).status).toBe(400);
    const update = ok<{ status: string; affected: number }>(await api.post(`${path}/updates`).send({ requestId: randomUUID(), body: 'Some pages are failing to load. We are on it.', customerVisible: true }));
    expect(update).toMatchObject({ status: 'IDENTIFIED', affected: 1 });

    const noticesA = ok<{ incidents: { id: string; status: string; message: string }[] }>(await ownerA.get('/api/v1/status/notices'));
    expect(noticesA.incidents.find((i) => i.id === id)).toMatchObject({ status: 'IDENTIFIED', message: 'Some pages are failing to load. We are on it.' });
    expect(JSON.stringify(noticesA)).not.toContain(INTERNAL);
    expect(JSON.stringify(noticesA)).not.toContain('Primary database failover');
    expect(JSON.stringify(noticesA)).not.toContain(tenantB.companyId);
    const noticesB = ok<{ incidents: { id: string }[] }>(await ownerB.get('/api/v1/status/notices'));
    expect(noticesB.incidents.find((i) => i.id === id)).toBeUndefined();

    // Resolve, review and actions.
    ok(await api.post(`${path}/status`).send({ requestId: randomUUID(), status: 'RESOLVED', expectedVersion: moved.version }));
    detail = ok(await api.get(path));
    expect(detail.status).toBe('RESOLVED');
    expect((await api.post(`${path}/status`).send({ requestId: randomUUID(), status: 'MONITORING', expectedVersion: detail.version })).status).toBe(409);
    const review = { summary: 'The primary database failed over.', rootCause: 'A disk filled up on the primary.', contributingFactors: 'No disk alert.', expectedVersion: 0 };
    ok(await api.put(`${path}/review`).send({ ...review, requestId: randomUUID() }));
    expect((await api.put(`${path}/review`).send({ ...review, requestId: randomUUID() })).status).toBe(409);
    const action = ok<{ id: string }>(await api.post(`${path}/actions`).send({ requestId: randomUUID(), title: 'Add a disk space alert', ownerId: adminId, dueOn: '2027-01-15' }));
    expect((await api.post(`${path}/actions`).send({ requestId: randomUUID(), title: 'Give it to a tenant', ownerId: tenantA.user.id, dueOn: '2027-01-15' })).status).toBe(400);
    const listed = ok<{ openActions: { id: string }[] }>(await api.get('/api/v1/platform/incidents?status=all'));
    expect(listed.openActions.map((a) => a.id)).toContain(action.id);
    ok(await api.post(`${path}/actions/${action.id}/state`).send({ requestId: randomUUID(), done: true }));
    const final = ok<{ actions: { status: string; doneBy: { id: string } }[]; timeline: { kind: string; body: string | null }[]; review: { version: number } }>(await api.get(path));
    expect(final.actions[0]).toMatchObject({ status: 'DONE', doneBy: { id: adminId } });
    expect(final.review.version).toBe(1);
    expect(final.timeline.map((t) => t.kind)).toEqual(['created', 'acknowledged', 'status', 'note', 'linked', 'published', 'status', 'review', 'action_added', 'action_done']);

    // Audited without note text; the timeline cannot be changed.
    for (const action of ['platform_incident_create', 'platform_incident_acknowledge', 'platform_incident_status', 'platform_incident_note', 'platform_incident_link', 'platform_incident_publish', 'platform_incident_review', 'platform_incident_action']) {
      expect([action, (await audits(action, since)).length > 0]).toEqual([action, true]);
    }
    expect((await audits('platform_incident_create', since)).length).toBe(1);
    const noteAudit = JSON.stringify(await audits('platform_incident_note', since));
    expect(noteAudit).not.toContain(INTERNAL);
    const changed = await asSystem(() => prisma.platformIncidentEvent.updateMany({ where: { incidentId: id }, data: { body: 'rewritten' } }));
    const removed = await asSystem(() => prisma.platformIncidentUpdate.deleteMany({ where: { incidentId: id } }));
    expect([changed.count, removed.count]).toEqual([0, 0]);
  });

  it('shows a maintenance window to the affected workspace only, until it is cancelled', async () => {
    if (!E2E_DB_ENABLED) return;
    const since = new Date();
    const api = await admin();
    const startsAt = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const endsAt = new Date(Date.now() + 2 * 86_400_000 + 3_600_000).toISOString();
    const base = { reason: 'Database upgrade', title: 'Planned upgrade', message: 'The app may be unavailable for up to an hour.', services: ['database'], scope: 'TENANTS', companyIds: [tenantB.companyId] };
    expect((await api.post('/api/v1/platform/maintenance').send({ ...base, requestId: randomUUID(), startsAt: endsAt, endsAt: startsAt })).status).toBe(400);
    expect((await api.post('/api/v1/platform/maintenance').send({ ...base, requestId: randomUUID(), startsAt, endsAt: new Date(Date.now() + 10 * 86_400_000).toISOString() })).status).toBe(400);
    const windowId = ok<{ id: string }>(await api.post('/api/v1/platform/maintenance').send({ ...base, requestId: randomUUID(), startsAt, endsAt })).id;

    const ownerA = authed(app, tenantA.token);
    const ownerB = authed(app, tenantB.token);
    const seen = async (who: typeof ownerA) => ok<{ maintenance: { id: string; message: string; inProgress: boolean }[] }>(await who.get('/api/v1/status/notices')).maintenance.find((m) => m.id === windowId);
    expect(await seen(ownerB)).toMatchObject({ message: base.message, inProgress: false });
    expect(await seen(ownerA)).toBeUndefined();

    ok(await api.post(`/api/v1/platform/maintenance/${windowId}/cancel`).send({ requestId: randomUUID(), reason: 'Moved to next week' }));
    expect(await seen(ownerB)).toBeUndefined();
    expect((await api.post(`/api/v1/platform/maintenance/${windowId}/cancel`).send({ requestId: randomUUID(), reason: 'Again' })).status).toBe(409);
    const upcoming = ok<{ id: string }[]>(await api.get('/api/v1/platform/maintenance?when=upcoming'));
    expect(upcoming.find((m) => m.id === windowId)).toBeUndefined();
    expect((await audits('platform_maintenance_schedule', since)).length).toBe(1);
    expect((await audits('platform_maintenance_cancel', since))[0].reason).toBe('Moved to next week');
  });
});
