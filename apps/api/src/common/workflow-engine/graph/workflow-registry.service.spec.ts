import { ConflictException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '@/prisma/prisma.service';
import { ActionRegistry } from '../plugins/action-registry';
import { ConditionRegistry } from '../plugins/condition-registry';
import { TriggerRegistry } from '../plugins/trigger-registry';
import { INVOICE_DUNNING_GRAPH, SYSTEM_WORKFLOWS } from './default-workflows';
import type { WorkflowGraphDef, WorkflowNodeDef } from './graph-types';
import { WorkflowRegistryService } from './workflow-registry.service';

const COMPANY = '11111111-1111-4111-8111-111111111111';

const GRAPH: WorkflowGraphDef = {
  key: 'k',
  name: 'n',
  nodes: [
    { key: 'e', kind: 'ENTRY' },
    { key: 'a', kind: 'ACTION', action: { type: 'notify.in-app' } },
    { key: 't', kind: 'TERMINAL', terminalReason: 'done' },
  ],
  edges: [
    { from: 'e', to: 'a' },
    { from: 'a', to: 't' },
  ],
};

const uniqueViolation = () =>
  new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' });

/** GRAPH with its action node replaced. */
const withAction = (action: WorkflowNodeDef['action']): WorkflowGraphDef => ({
  ...GRAPH,
  nodes: GRAPH.nodes.map((n) => (n.key === 'a' ? { ...n, action } : n)),
});

/** The details of the 422 a publish was refused with. */
async function refusal(promise: Promise<unknown>): Promise<{ message: string; details: { code: string; nodeKey?: string; message: string }[] }> {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(UnprocessableEntityException);
  const body = (error as UnprocessableEntityException).getResponse() as { code: string; message: string; details: { code: string; message: string }[] };
  expect(body.code).toBe('WORKFLOW_INVALID');
  return body;
}

/** In-memory graph/version tables behind the subset of Prisma the registry uses. */
/** Connections by name; a plain name is a REST connection. */
function setup(connections: (string | { name: string; kind: string })[] = []) {
  const rows = connections.map((c) => (typeof c === 'string' ? { name: c, kind: 'REST' } : c));
  const graphs: { id: string; companyId: string | null; key: string; name: string; latestVersion: number }[] = [];
  const versions: { id: string; graphId: string; version: number; status: string; document: unknown }[] = [];
  const failNext: Error[] = [];
  const tx = {
    workflowGraph: {
      findFirst: jest.fn(async ({ where }: { where: { companyId: string | null; key: string } }) =>
        graphs.find((g) => g.companyId === where.companyId && g.key === where.key) ?? null,
      ),
      create: jest.fn(async ({ data }: { data: Omit<(typeof graphs)[number], 'id'> }) => {
        const row = { ...data, id: `g${graphs.length + 1}` };
        graphs.push(row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: { latestVersion: { increment: number }; name: string } }) => {
        const row = graphs.find((g) => g.id === where.id)!;
        row.latestVersion += data.latestVersion.increment;
        row.name = data.name;
        return { latestVersion: row.latestVersion };
      }),
    },
    workflowVersion: {
      create: jest.fn(async ({ data }: { data: Omit<(typeof versions)[number], 'id'> }) => {
        const next = failNext.shift();
        if (next) throw next;
        const row = { ...data, id: `v${versions.length + 1}` };
        versions.push(row);
        return row;
      }),
    },
    workflowNode: { createMany: jest.fn(async () => ({ count: 0 })) },
  };
  const prisma = {
    ...tx,
    workflowGraph: {
      ...tx.workflowGraph,
      findFirst: jest.fn(async ({ where }: { where: { companyId: string | null; key: string } }) => {
        const graph = graphs.find((g) => g.companyId === where.companyId && g.key === where.key);
        if (!graph) return null;
        const latest = versions.filter((v) => v.graphId === graph.id).sort((a, b) => b.version - a.version).slice(0, 1);
        return { ...graph, versions: latest };
      }),
    },
    integrationConnection: {
      findMany: jest.fn(async ({ where }: { where: { companyId: string; name: { in: string[] } } }) => rows.filter((row) => where.name.in.includes(row.name))),
    },
    $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  const service = new WorkflowRegistryService(prisma as unknown as PrismaService, new ActionRegistry(), new ConditionRegistry(), new TriggerRegistry());
  return { service, prisma, graphs, versions, failNext };
}

describe('WorkflowRegistryService.publish', () => {
  it('validates a draft without persisting and returns compiler errors', async () => {
    const { service, prisma } = setup();
    const result = await service.validate(COMPANY, { ...GRAPH, nodes: [...GRAPH.nodes, { key: 'orphan', kind: 'TERMINAL' }] });
    expect(result.valid).toBe(false);
    expect(result.errors.map((e) => e.code)).toContain('UNREACHABLE');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses an invalid graph with 422 WORKFLOW_INVALID and every compiler error', async () => {
    const { service, prisma } = setup();
    const bad = { ...GRAPH, nodes: [...GRAPH.nodes, { key: 'e2', kind: 'ENTRY' as const }] };
    const error = await service.publish(COMPANY, bad).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UnprocessableEntityException);
    const body = (error as UnprocessableEntityException).getResponse() as { code: string; details: { code: string }[] };
    expect(body.code).toBe('WORKFLOW_INVALID');
    expect(body.details.map((d) => d.code)).toContain('ENTRY_COUNT');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses a body that is not a graph with 422 instead of crashing', async () => {
    const { service } = setup();
    for (const body of [null, {}, { key: 'k', name: 'n', nodes: 'x', edges: [] }, { key: 'k', name: 'n', nodes: [1], edges: [{}] }]) {
      const error = await service.publish(COMPANY, body as unknown as WorkflowGraphDef).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(UnprocessableEntityException);
      const details = ((error as UnprocessableEntityException).getResponse() as { details: { code: string }[] }).details;
      expect(details.every((d) => d.code === 'BAD_SHAPE')).toBe(true);
    }
  });

  it('refuses actions and conditions this release does not have, and parameters outside their contract', async () => {
    const { service, prisma } = setup();
    const typo = await refusal(service.publish(COMPANY, withAction({ type: 'notify.typo' })));
    expect(typo.details).toEqual([expect.objectContaining({ code: 'UNKNOWN_ACTION', nodeKey: 'a' })]);
    expect(typo.message).toBe('Cannot publish workflow "k": it has 1 error(s)');

    const condition: WorkflowGraphDef = {
      ...GRAPH,
      nodes: [
        { key: 'e', kind: 'ENTRY' },
        { key: 'c', kind: 'CONDITION', condition: { type: 'invoice.typo' } },
        { key: 'a', kind: 'ACTION', action: { type: 'approval', params: { approverRole: 'KING', note: 'x' } } },
        { key: 't', kind: 'TERMINAL', terminalReason: 'done' },
      ],
      edges: [
        { from: 'e', to: 'c' },
        { from: 'c', to: 'a', when: true },
        { from: 'c', to: 't', when: false },
        { from: 'a', to: 't' },
      ],
    };
    const codes = (await refusal(service.publish(COMPANY, condition))).details.map((d) => d.code);
    expect(codes).toEqual(expect.arrayContaining(['UNKNOWN_CONDITION', 'UNKNOWN_ROLE']));

    const param = await refusal(service.publish(COMPANY, withAction({ type: 'webhook', params: { url: 'https://hooks.example.com/in', retries: 3, headers: 'x' } })));
    expect(param.details.map((d) => d.code).sort()).toEqual(['BAD_PARAM', 'UNKNOWN_PARAM']);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses a webhook that carries a credential instead of naming a vault secret', async () => {
    const { service, prisma } = setup();
    const inline = withAction({ type: 'webhook', params: { url: 'https://hooks.example.com/in', headers: { Authorization: 'Bearer abc123' } } });
    expect((await refusal(service.publish(COMPANY, inline))).details).toEqual([expect.objectContaining({ code: 'PLAINTEXT_CREDENTIAL', nodeKey: 'a' })]);
    const query = withAction({ type: 'webhook', params: { url: 'https://hooks.example.com/in?api_key=abc123' } });
    expect((await refusal(service.publish(COMPANY, query))).details.map((d) => d.code)).toEqual(['PLAINTEXT_CREDENTIAL']);
    const both = withAction({ type: 'webhook', params: { connection: 'erp', url: 'https://erp.example.com' } });
    expect((await refusal(service.publish(COMPANY, both))).details.map((d) => d.code)).toEqual(['BAD_WEBHOOK']);
    expect(prisma.$transaction).not.toHaveBeenCalled();

    const vaulted = withAction({ type: 'webhook', params: { url: 'https://hooks.example.com/in', headers: { Authorization: 'Bearer {{secret:HOOK_TOKEN}}' } } });
    await expect(service.publish(COMPANY, vaulted)).resolves.toMatchObject({ version: 1 });
  });

  it('checks a webhook body template: known fields only, and no secrets in it', async () => {
    const { service, prisma } = setup();
    const unknown = await refusal(service.publish(COMPANY, withAction({ type: 'webhook', params: { url: 'https://hooks.example.com/in', body: { n: '{{invoice.amount}}' } } })));
    expect(unknown.details).toEqual([expect.objectContaining({ code: 'UNKNOWN_FIELD', nodeKey: 'a' })]);
    const secret = await refusal(service.publish(COMPANY, withAction({ type: 'webhook', params: { url: 'https://hooks.example.com/in', body: { key: '{{secret:K}}' } } })));
    expect(secret.details.map((d) => d.code)).toEqual(['BAD_TEMPLATE']);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    await expect(
      service.publish(COMPANY, withAction({ type: 'webhook', params: { url: 'https://hooks.example.com/in', body: { n: '{{invoice.number}}', total: '{{invoice.total}}' } } })),
    ).resolves.toMatchObject({ version: 1 });
  });

  it("publishes a webhook only through one of the company's own connections", async () => {
    const { service, prisma } = setup(['erp', { name: 'store', kind: 'SHOPIFY' }]);
    const missing = await refusal(service.publish(COMPANY, withAction({ type: 'webhook', params: { connection: 'crm', path: '/orders' } })));
    expect(missing.details).toEqual([expect.objectContaining({ code: 'UNKNOWN_CONNECTION', message: 'No connection named crm' })]);
    expect(prisma.integrationConnection.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: COMPANY, name: { in: ['crm'] } } }));

    await expect(service.publish(COMPANY, withAction({ type: 'webhook', params: { connection: 'erp', path: '/orders' } }))).resolves.toMatchObject({ version: 1 });

    // A Shopify connection is the store's Admin API, not a webhook target.
    const shopify = await refusal(service.publish(COMPANY, withAction({ type: 'webhook', params: { connection: 'store', path: '/orders' } })));
    expect(shopify.details).toEqual([expect.objectContaining({ code: 'CONNECTION_KIND', message: 'Connection store is a SHOPIFY connection; a webhook needs a REST connection' })]);

    // A system default runs for every tenant, so it cannot name a company's connection.
    prisma.integrationConnection.findMany.mockClear();
    const system = await refusal(service.publish(null, withAction({ type: 'webhook', params: { connection: 'erp', path: '/orders' } })));
    expect(system.details.map((d) => d.code)).toEqual(['UNKNOWN_CONNECTION']);
    expect(prisma.integrationConnection.findMany).not.toHaveBeenCalled();
  });

  it("publishes an email step only with real addresses, known fields and one of the company's mail servers", async () => {
    const { service, prisma } = setup(['erp', { name: 'mail', kind: 'SMTP' }]);
    const mail = (params: Record<string, unknown> = {}) =>
      withAction({ type: 'smtp.send', params: { connection: 'mail', to: 'accounts@example.com', subject: 'Invoice {{invoice.number}} is overdue', text: 'Balance {{invoice.balance}}', ...params } });
    await expect(service.publish(COMPANY, mail())).resolves.toMatchObject({ version: 1 });

    // Addresses the author chose, never a field: messages to customers go through notify.customer.
    expect((await refusal(service.publish(COMPANY, mail({ to: '{{customer.email}}' })))).details).toEqual([expect.objectContaining({ code: 'BAD_MAIL', nodeKey: 'a' })]);
    expect((await refusal(service.publish(COMPANY, mail({ text: 'Amount {{invoice.amount}}' })))).details.map((d) => d.code)).toEqual(['UNKNOWN_FIELD']);
    expect((await refusal(service.publish(COMPANY, mail({ text: 'Password {{secret:SMTP_PASSWORD}}' })))).details.map((d) => d.code)).toEqual(['BAD_TEMPLATE']);

    // An email leaves through a mail server, and a webhook does not post to one.
    const rest = await refusal(service.publish(COMPANY, mail({ connection: 'erp' })));
    expect(rest.details).toEqual([expect.objectContaining({ code: 'CONNECTION_KIND', message: 'Connection erp is a REST connection; an email needs an SMTP connection' })]);
    const hook = await refusal(service.publish(COMPANY, withAction({ type: 'webhook', params: { connection: 'mail' } })));
    expect(hook.details).toEqual([expect.objectContaining({ code: 'CONNECTION_KIND', message: 'Connection mail is an SMTP connection; a webhook needs a REST connection' })]);
    expect((await refusal(service.publish(COMPANY, mail({ connection: 'gone' })))).details.map((d) => d.code)).toEqual(['UNKNOWN_CONNECTION']);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('checks the trigger a graph names against this release', async () => {
    const { service, prisma } = setup();
    const codes = async (def: WorkflowGraphDef) => (await refusal(service.publish(COMPANY, def))).details.map((d) => d.code);
    expect(await codes({ ...GRAPH, trigger: { type: 'invoice.typo' } })).toEqual(['UNKNOWN_TRIGGER']);
    expect(await codes({ ...GRAPH, trigger: 'invoice.due' } as unknown as WorkflowGraphDef)).toEqual(['BAD_TRIGGER']);
    expect(await codes({ ...GRAPH, trigger: { type: 'invoice.paid', version: 2 } })).toEqual(['TRIGGER_VERSION']);
    expect(await codes({ ...GRAPH, trigger: { type: 'invoice.paid', params: { days: 3 } } })).toEqual(['UNKNOWN_PARAM']);
    // A trigger tied to a key starts only that key, and that key only runs on it.
    expect(await codes({ ...GRAPH, trigger: { type: 'invoice.due' } })).toEqual(['TRIGGER_KEY']);
    expect(await codes({ ...GRAPH, key: 'invoice-dunning', trigger: { type: 'invoice.paid' } })).toEqual(['TRIGGER_KEY']);
    expect(prisma.$transaction).not.toHaveBeenCalled();

    // A deferred trigger is accepted (it just starts nothing yet), with or without its version.
    await expect(service.publish(COMPANY, { ...GRAPH, trigger: { type: 'stock.fell-below-minimum', version: 1 } })).resolves.toMatchObject({ version: 1 });
    // invoice-dunning saved before triggers existed names none, and keeps publishing.
    await expect(service.publish(COMPANY, { ...GRAPH, key: 'invoice-dunning' })).resolves.toMatchObject({ version: 1 });
    await expect(service.publish(COMPANY, { ...GRAPH, key: 'invoice-dunning', trigger: { type: 'invoice.due', version: 1 } })).resolves.toMatchObject({ version: 2 });
  });

  it('accepts every system default it seeds', async () => {
    const { service } = setup();
    for (const def of SYSTEM_WORKFLOWS) await expect(service.publish(null, def)).resolves.toMatchObject({ version: 1 });
  });

  it('numbers versions 1, 2, … per graph and never mutates an earlier one', async () => {
    const { service, versions } = setup();
    expect((await service.publish(COMPANY, GRAPH)).version).toBe(1);
    expect((await service.publish(COMPANY, { ...GRAPH, name: 'renamed' })).version).toBe(2);
    expect((await service.publish(null, GRAPH)).version).toBe(1);
    expect(versions.map((v) => [v.graphId, v.version])).toEqual([
      ['g1', 1],
      ['g1', 2],
      ['g2', 1],
    ]);
    expect((versions[0].document as WorkflowGraphDef).name).toBe('n');
  });

  it('retries a unique-key race once', async () => {
    const { service, failNext, prisma } = setup();
    failNext.push(uniqueViolation());
    await expect(service.publish(COMPANY, GRAPH)).resolves.toMatchObject({ version: expect.any(Number) });
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
  });

  it('returns 409 when the race persists', async () => {
    const { service, failNext } = setup();
    failNext.push(uniqueViolation(), uniqueViolation());
    const error = await service.publish(COMPANY, GRAPH).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect(JSON.stringify((error as ConflictException).getResponse())).toContain('WORKFLOW_PUBLISH_CONFLICT');
  });

  it('does not retry other database errors', async () => {
    const { service, failNext, prisma } = setup();
    failNext.push(new Error('connection lost'));
    await expect(service.publish(COMPANY, GRAPH)).rejects.toThrow('connection lost');
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });
});

describe('WorkflowRegistryService.getPublished', () => {
  it("prefers the company's graph, falls back to the system default, and sees a new publish at once", async () => {
    const { service } = setup();
    expect(await service.getPublished(COMPANY, INVOICE_DUNNING_GRAPH.key)).toBeNull();

    await service.publish(null, INVOICE_DUNNING_GRAPH);
    expect(await service.getPublished(COMPANY, INVOICE_DUNNING_GRAPH.key)).toMatchObject({ graphId: 'g1', version: 1 });

    // The cached system fallback is dropped when the company publishes its own.
    await service.publish(COMPANY, INVOICE_DUNNING_GRAPH);
    expect(await service.getPublished(COMPANY, INVOICE_DUNNING_GRAPH.key)).toMatchObject({ graphId: 'g2', version: 1 });
  });
});
