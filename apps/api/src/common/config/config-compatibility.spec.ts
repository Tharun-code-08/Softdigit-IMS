import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { ActionRegistry } from '../workflow-engine/plugins/action-registry';
import { ConditionRegistry } from '../workflow-engine/plugins/condition-registry';
import { TriggerRegistry } from '../workflow-engine/plugins/trigger-registry';
import { CompatibilityScan, checkSnapshot, checkWorkflowDocument, currentRelease, readSnapshot, reconcileSnapshot, scanBlocksDeploy } from './config-compatibility';
import { PublishedSnapshot, compileSnapshot, draftsFromSnapshot } from './config-snapshot';
import { MODULE_KEYS } from './module-registry';

const SHOP = '11111111-1111-1111-1111-111111111111';

/** A snapshot as this release compiles it: company settings, a shop override and a custom field. */
const compiled = (): PublishedSnapshot =>
  compileSnapshot(
    [
      { shopId: null, moduleKey: 'contracts', enabled: false, config: {} },
      { shopId: null, moduleKey: 'purchase-orders', enabled: null, config: { mandatoryFields: ['remarks'], hiddenFields: ['rfqId'], label: 'Buying' } },
      { shopId: SHOP, moduleKey: 'sales', enabled: false, config: {} },
    ],
    new Set([SHOP]),
    7,
    [
      {
        moduleKey: 'products',
        fieldKey: 'grade',
        label: 'Grade',
        fieldType: 'select',
        options: [{ value: 'a', label: 'A' }],
        required: false,
        searchable: true,
        readRoles: [],
        writeRoles: [],
        sortOrder: 1,
      },
    ],
  ).snapshot;

/** The stored JSON of a compiled snapshot, edited the way an older release could have left it. */
const stored = (edit: (s: Record<string, any>) => void = () => undefined) => {
  const s = JSON.parse(JSON.stringify(compiled()));
  edit(s);
  return s;
};

describe('reconciling a stored snapshot with this release', () => {
  it('leaves a snapshot compiled by this release exactly as it is', () => {
    const snapshot = compiled();
    const out = reconcileSnapshot(snapshot);
    expect(out.issues).toEqual([]);
    expect(out.notes).toEqual([]);
    expect(out.snapshot).toEqual(snapshot);
    expect(checkSnapshot(snapshot)).toEqual({ status: 'compatible', schemaVersion: 1, issues: [], notes: [], remediation: null });
  });

  it('drops a field this release no longer has, keeping the rest of the list', () => {
    const { snapshot, report } = readSnapshot(stored((s) => (s.company['purchase-orders'].config.mandatoryFields = ['remarks', 'oldField'])));
    expect(snapshot.company['purchase-orders'].config.mandatoryFields).toEqual(['remarks']);
    expect(report.status).toBe('degraded');
    expect(report.issues).toEqual([{ path: 'modules.purchase-orders.config.mandatoryFields', message: '"oldField" is not a customizable field in this release; dropped' }]);
    expect(report.remediation).toMatch(/Publish a new version/);
  });

  it('shows a field that has become mandatory instead of hiding it', () => {
    const { snapshot, report } = readSnapshot(stored((s) => (s.company.products.config.hiddenFields = ['productCode', 'brand'])));
    expect(snapshot.company.products.config.hiddenFields).toEqual(['brand']);
    expect(report.issues.map((i) => i.message)).toEqual(['"productCode" is mandatory and cannot be hidden; it is shown']);
    // Listing an always-mandatory field as mandatory changes nothing, so it is not an issue.
    expect(readSnapshot(stored((s) => (s.company.products.config.mandatoryFields = ['productCode', 'brand']))).report).toMatchObject({ status: 'compatible', issues: [] });
    // A tenant field both mandatory and hidden is shown.
    const both = readSnapshot(stored((s) => Object.assign(s.company.products.config, { mandatoryFields: ['brand'], hiddenFields: ['brand'] })));
    expect(both.snapshot.company.products.config).toMatchObject({ mandatoryFields: ['brand'], hiddenFields: [] });
  });

  it('ignores settings this release does not have, and an invalid label', () => {
    const { snapshot, report } = readSnapshot(
      stored((s) => {
        s.company.invoices.config.retired = true;
        s.company.invoices.config.label = '';
      }),
    );
    expect(snapshot.company.invoices.config).toEqual({ mandatoryFields: [], hiddenFields: [] });
    expect(report.issues.map((i) => i.path)).toEqual(['modules.invoices.config.retired', 'modules.invoices.config.label']);
  });

  it('turns a module back on that can no longer be disabled', () => {
    const { snapshot, report } = readSnapshot(stored((s) => (s.company.settings.enabled = false)));
    expect(snapshot.company.settings.enabled).toBe(true);
    expect(report.issues).toEqual([{ path: 'modules.settings.enabled', message: 'Settings can no longer be disabled; it is on' }]);
  });

  it('has Notifications on for the company and in every shop, whatever a stored version says, so it can also be restored', () => {
    const { snapshot, report } = readSnapshot(
      stored((s) => {
        s.company.notifications.enabled = false;
        s.shops[SHOP].notifications = { enabled: false, config: {} };
      }),
    );
    expect(snapshot.company.notifications.enabled).toBe(true);
    expect(snapshot.shops[SHOP]).toEqual({ sales: { enabled: false, config: {} } });
    expect(report.issues.map((i) => i.path)).toEqual(['modules.notifications.enabled', `shops.${SHOP}.notifications.enabled`]);
    expect(compileSnapshot(draftsFromSnapshot(snapshot), new Set([SHOP]), 8).issues).toEqual([]);
  });

  it('reports a dependency a module gained since, without changing what the tenant set', () => {
    const { snapshot, report } = readSnapshot(
      stored((s) => {
        s.company.products.enabled = false;
        s.company.rfqs.enabled = false;
        s.company['purchase-orders'].enabled = false;
        s.company['goods-receipts'].enabled = false;
        s.company.returns.enabled = false;
        s.company.sales.enabled = false;
        s.company['sales-quotations'].enabled = false;
        s.company['goods-issues'].enabled = false;
        s.company['barcode-print'].enabled = true; // depends on products
      }),
    );
    expect(snapshot.company['barcode-print'].enabled).toBe(true);
    expect(report.issues.map((i) => i.path)).toEqual(['modules.barcode-print.enabled']);
    expect(report.issues[0].message).toMatch(/requires Products.*stays unavailable until that is enabled/);
  });

  it('notes modules added or removed since, which change nothing a tenant set', () => {
    const { snapshot, report } = readSnapshot(
      stored((s) => {
        delete s.company['barcode-print'];
        s.company.teleport = { enabled: true, config: { mandatoryFields: [], hiddenFields: [] } };
      }),
    );
    expect(snapshot.company['barcode-print']).toEqual({ enabled: true, config: { mandatoryFields: [], hiddenFields: [] } });
    expect(Object.keys(snapshot.company)).toEqual([...MODULE_KEYS]);
    expect(report.status).toBe('compatible');
    expect(report.notes).toEqual([
      'modules.barcode-print: not in this version (added by a later release); its defaults apply',
      'modules.teleport: not a module in this release; ignored',
    ]);
  });

  it('keeps valid shop overrides and drops settings that cannot be set per shop', () => {
    const { snapshot, report } = readSnapshot(stored((s) => (s.shops[SHOP].sales.config = { label: 'Counter' })));
    expect(snapshot.shops[SHOP].sales).toEqual({ enabled: false, config: {} });
    expect(report.issues).toEqual([{ path: `shops.${SHOP}.sales.config.label`, message: 'Cannot be set per shop in this release; ignored' }]);
  });

  it('hides a custom field this release cannot use, keeping its stored values', () => {
    const { snapshot, report } = readSnapshot(
      stored((s) => (s.customFields.returns = [{ ...s.customFields.products[0], fieldKey: 'reason_code' }])),
    );
    expect(snapshot.customFields?.returns).toEqual([]);
    expect(snapshot.customFields?.products).toHaveLength(1);
    expect(report.issues).toEqual([{ path: 'customFields.returns.reason_code', message: expect.stringMatching(/does not support custom fields; the field is hidden \(stored values are kept\)$/) }]);
  });

  it('says why a snapshot cannot be read at all', () => {
    expect(checkSnapshot(stored((s) => (s.schemaVersion = 2)))).toMatchObject({ status: 'incompatible', schemaVersion: 2, remediation: expect.stringMatching(/newer release/) });
    expect(checkSnapshot(null)).toMatchObject({ status: 'incompatible', schemaVersion: null });
  });
});

// CI: every shape of snapshot that releases have stored must still read on this one.
// When a registry change breaks one, add a migration (snapshot-migrations.ts) or a
// reconciliation rule, and record the expected result here.
describe('historical snapshot fixtures', () => {
  const dir = join(__dirname, 'snapshot-fixtures');
  const expected: Record<string, { status: string; notes?: number; issues?: number }> = {
    // Notes: modules added since (pricing, crm-groups, employees (HR), dispatch (B3.5a), serials (B3.7a), accounting, compliance (module partition), barcode-print, api-access (B6.2a), upgrade).
    'v1-pre-custom-fields.json': { status: 'compatible', notes: 10 },
    'v1-shops-and-custom-fields.json': { status: 'compatible' },
  };

  it('covers every fixture file', () => {
    expect(readdirSync(dir).filter((f) => f.endsWith('.json')).sort()).toEqual(Object.keys(expected).sort());
  });

  it.each(Object.entries(expected))('%s still reads cleanly', (file, want) => {
    const report = checkSnapshot(JSON.parse(readFileSync(join(dir, file), 'utf8')));
    expect({ status: report.status, issues: report.issues }).toEqual({ status: want.status, issues: [] });
    if (want.notes !== undefined) expect(report.notes).toHaveLength(want.notes);
  });
});

describe('workflow versions against this release', () => {
  const catalog = { actions: new ActionRegistry(), conditions: new ConditionRegistry() };
  const doc = (action: Record<string, unknown>, condition?: Record<string, unknown>) => ({
    nodes: [
      { key: 'start', kind: 'ENTRY' },
      { key: 'act', kind: 'ACTION', action },
      ...(condition ? [{ key: 'check', kind: 'CONDITION', condition }] : []),
      { key: 'end', kind: 'TERMINAL' },
    ],
  });

  it('accepts what this release runs', () => {
    expect(checkWorkflowDocument(doc({ type: 'notify.customer', channel: 'AUTO' }, { type: 'amount.gt', params: { value: 5 } }), catalog)).toMatchObject({ status: 'compatible', issues: [] });
  });

  it('flags an action or condition this release does not have as incompatible', () => {
    const r = checkWorkflowDocument(doc({ type: 'fax.send' }, { type: 'moon.full' }), catalog);
    expect(r.status).toBe('incompatible');
    expect(r.issues.map((i) => i.path)).toEqual(['nodes.act.action', 'nodes.check.condition']);
    expect(r.remediation).toMatch(/Threads already running on this version keep it/);
  });

  it('flags parameters that break a contract as degraded, and notes placeholders', () => {
    const r = checkWorkflowDocument(doc({ type: 'webhook', params: { urll: 'https://h.example.com' } }), catalog);
    expect(r).toMatchObject({ status: 'degraded', issues: [expect.objectContaining({ path: 'nodes.act.action.params.urll' })] });
    expect(checkWorkflowDocument(doc({ type: 'crm.update' }), catalog).notes).toEqual(['nodes.act.action: "crm.update" is not implemented yet and does nothing']);
    expect(checkWorkflowDocument({ nodes: 'x' }, catalog).status).toBe('incompatible');
  });

  it('flags a webhook body template that names a field this release does not have as degraded', () => {
    const r = checkWorkflowDocument(doc({ type: 'webhook', params: { url: 'https://h.example.com', body: { n: '{{invoice.number}}', old: '{{invoice.retired}}' } } }), catalog);
    expect(r).toMatchObject({ status: 'degraded', issues: [expect.objectContaining({ path: 'nodes.act.action.params.body', message: expect.stringContaining('no field "invoice.retired"') })] });
    expect(checkWorkflowDocument(doc({ type: 'webhook', params: { url: 'https://h.example.com', body: { n: '{{invoice.number}}' } } }), catalog).status).toBe('compatible');
  });

  it('flags an email whose subject or text names a field this release does not have as degraded', () => {
    const mail = (text: string) => doc({ type: 'smtp.send', params: { connection: 'mail', to: 'accounts@example.com', subject: 'Invoice {{invoice.number}}', text } });
    expect(checkWorkflowDocument(mail('Balance {{invoice.balance}}'), catalog).status).toBe('compatible');
    expect(checkWorkflowDocument(mail('Balance {{invoice.retired}}'), catalog)).toMatchObject({
      status: 'degraded',
      issues: [expect.objectContaining({ path: 'nodes.act.action.params', message: expect.stringContaining('text: no field "invoice.retired"') })],
    });
  });

  it('checks the trigger a stored workflow names, when the catalog has triggers', () => {
    const withTriggers = { ...catalog, triggers: new TriggerRegistry() };
    const ok = doc({ type: 'notify.customer' });
    expect(checkWorkflowDocument({ ...ok, trigger: { type: 'invoice.due', version: 1 } }, withTriggers)).toMatchObject({ status: 'compatible', notes: [] });
    // A trigger this release does not have starts nothing: incompatible.
    const gone = checkWorkflowDocument({ ...ok, trigger: { type: 'order.shipped' } }, withTriggers);
    expect(gone).toMatchObject({ status: 'incompatible', issues: [expect.objectContaining({ path: 'trigger' })] });
    // Written for another version of a trigger, or with parameters it does not take: degraded.
    expect(checkWorkflowDocument({ ...ok, trigger: { type: 'invoice.due', version: 2 } }, withTriggers)).toMatchObject({
      status: 'degraded',
      issues: [expect.objectContaining({ path: 'trigger.version', message: expect.stringMatching(/version 1 in this release; this workflow was written for version 2/) })],
    });
    expect(checkWorkflowDocument({ ...ok, trigger: { type: 'invoice.due', params: { days: 1 } } }, withTriggers).issues.map((i) => i.path)).toEqual(['trigger.params.days']);
    // A deferred trigger is noted, as a placeholder action is.
    expect(checkWorkflowDocument({ ...ok, trigger: { type: 'invoice.paid' } }, withTriggers).notes).toEqual(['trigger: "invoice.paid" is not wired yet; nothing starts this workflow']);
    // Without triggers in the catalog (older callers), the trigger is not checked.
    expect(checkWorkflowDocument({ ...ok, trigger: { type: 'order.shipped' } }, catalog).status).toBe('compatible');
  });

  it('blocks a deploy on anything incompatible, and on degraded items when strict', () => {
    const scan = (companies: Partial<Record<string, number>>, workflows: Partial<Record<string, number>> = {}) =>
      ({ summary: { companies: { incompatible: 0, degraded: 0, ...companies }, workflows: { incompatible: 0, degraded: 0, ...workflows } } }) as unknown as CompatibilityScan;
    expect(scanBlocksDeploy(scan({}))).toBe(false);
    expect(scanBlocksDeploy(scan({ degraded: 2 }))).toBe(false);
    expect(scanBlocksDeploy(scan({ degraded: 2 }), true)).toBe(true);
    expect(scanBlocksDeploy(scan({}, { incompatible: 1 }))).toBe(true);
  });
});

describe('release identity', () => {
  it('records APP_VERSION with the short commit when deploy.sh provides it', () => {
    expect(currentRelease({ APP_VERSION: '1.4.0', APP_COMMIT_SHA: '0123456789abcdef' })).toBe('1.4.0+0123456');
    expect(currentRelease({ APP_VERSION: '1.4.0' })).toBe('1.4.0');
    expect(currentRelease({ APP_COMMIT_SHA: 'abcdef1234' })).toBe('+abcdef1');
    expect(currentRelease({})).toBeNull();
  });
});
