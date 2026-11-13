/**
 * Field mapping for webhook bodies (#195). A webhook node may carry a JSON
 * `body` template instead of sending the workflow context as it is. String
 * values in it may name fields as {{invoice.number}}: a string that is only a
 * placeholder becomes the field's value with its type (a number stays a
 * number); any other string has its placeholders filled in as text.
 *
 * Declarative only: no expressions or code, a fixed list of fields, and size
 * limits. Secrets never go in a body; they belong in headers, which the vault
 * fills in at send time.
 */

/** Every field a template may use, with what it holds. */
export const TEMPLATE_FIELDS = {
  'invoice.number': 'Invoice number',
  'invoice.date': 'Invoice date (YYYY-MM-DD)',
  'invoice.dueDate': 'Due date (YYYY-MM-DD), or null',
  'invoice.currency': 'Currency code',
  'invoice.status': 'Invoice status',
  'invoice.total': 'Total value',
  'invoice.tax': 'Tax amount',
  'invoice.discount': 'Discount amount',
  'invoice.paid': 'Amount paid',
  'invoice.credited': 'Amount credited by credit notes',
  'invoice.balance': 'Amount still due: total - paid - credited',
  'customer.code': 'Customer code',
  'customer.name': 'Customer name',
  'customer.email': 'Customer email, or null',
  'customer.phone': 'Customer phone, or null',
  'customer.taxId': 'Customer tax id (GSTIN), or null',
  'customer.pan': 'Customer PAN, or null',
  'customer.city': 'Customer city, or null',
  'customer.state': 'Customer state, or null',
  'customer.postalCode': 'Customer postal code, or null',
  'customer.country': 'Customer country, or null',
  'workflow.key': 'Workflow key',
  'workflow.version': 'Workflow version',
  'workflow.node': 'The node sending it',
  correlationId: 'Correlation id of the run',
} as const;

export type TemplateField = keyof typeof TEMPLATE_FIELDS;
export type TemplateValue = string | number | boolean | null;
/** Field values for one run. A field that is missing renders as null (or an empty string inside text). */
export type TemplateFields = Partial<Record<TemplateField, TemplateValue>>;

/** Records a template's root objects, so a run loads only what it uses. */
export type TemplateRoot = 'invoice' | 'customer';

export const TEMPLATE_LIMITS = { maxDepth: 6, maxNodes: 200, maxBytes: 8 * 1024 } as const;

const PLACEHOLDER = /\{\{\s*([A-Za-z][A-Za-z0-9.]*)\s*\}\}/g;
const ONLY_PLACEHOLDER = /^\{\{\s*([A-Za-z][A-Za-z0-9.]*)\s*\}\}$/;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isField = (name: string): name is TemplateField => Object.prototype.hasOwnProperty.call(TEMPLATE_FIELDS, name);

export type TemplateIssue = { code: 'BAD_TEMPLATE' | 'UNKNOWN_FIELD'; message: string };

/**
 * Every problem with one templated string, such as an email's subject (#195): a secret, or a field
 * this release does not have. `path` names it in the message.
 */
export function textTemplateIssues(value: string, path: string): TemplateIssue[] {
  if (value.includes('{{secret:')) return [{ code: 'BAD_TEMPLATE', message: `${path}: a secret cannot go in a message` }];
  return [...value.matchAll(PLACEHOLDER)]
    .filter(([, name]) => !isField(name))
    .map(([, name]) => ({ code: 'UNKNOWN_FIELD' as const, message: `${path}: no field "${name}" (fields: ${Object.keys(TEMPLATE_FIELDS).join(', ')})` }));
}

/** Every problem with a body template, so a workflow is refused at save time rather than sending garbage. */
export function templateIssues(body: unknown): TemplateIssue[] {
  if (!isObject(body)) return [{ code: 'BAD_TEMPLATE', message: 'body must be a JSON object' }];
  let size: number;
  try {
    size = Buffer.byteLength(JSON.stringify(body));
  } catch {
    return [{ code: 'BAD_TEMPLATE', message: 'body must be plain JSON' }];
  }
  if (size > TEMPLATE_LIMITS.maxBytes) return [{ code: 'BAD_TEMPLATE', message: `body is ${size} bytes; at most ${TEMPLATE_LIMITS.maxBytes}` }];
  const issues: TemplateIssue[] = [];
  let nodes = 0;
  const walk = (value: unknown, depth: number, path: string) => {
    nodes += 1;
    if (depth > TEMPLATE_LIMITS.maxDepth) {
      issues.push({ code: 'BAD_TEMPLATE', message: `${path}: nested deeper than ${TEMPLATE_LIMITS.maxDepth} levels` });
      return;
    }
    if (typeof value === 'string') {
      if (value.includes('{{secret:')) {
        issues.push({ code: 'BAD_TEMPLATE', message: `${path}: a secret cannot go in a body; refer to it in a header instead` });
        return;
      }
      for (const [, name] of value.matchAll(PLACEHOLDER)) {
        if (!isField(name)) issues.push({ code: 'UNKNOWN_FIELD', message: `${path}: no field "${name}" (fields: ${Object.keys(TEMPLATE_FIELDS).join(', ')})` });
      }
      return;
    }
    if (Array.isArray(value)) return value.forEach((v, i) => walk(v, depth + 1, `${path}[${i}]`));
    if (isObject(value)) return Object.entries(value).forEach(([k, v]) => walk(v, depth + 1, `${path}.${k}`));
  };
  walk(body, 0, 'body');
  if (nodes > TEMPLATE_LIMITS.maxNodes) issues.unshift({ code: 'BAD_TEMPLATE', message: `body has ${nodes} values; at most ${TEMPLATE_LIMITS.maxNodes}` });
  return issues;
}

/** The roots (invoice, customer) a template reads, so a run loads only those. */
export function templateRoots(body: unknown): Set<TemplateRoot> {
  const roots = new Set<TemplateRoot>();
  const walk = (value: unknown) => {
    if (typeof value === 'string') {
      for (const [, name] of value.matchAll(PLACEHOLDER)) {
        const root = name.split('.')[0];
        if (root === 'invoice' || root === 'customer') roots.add(root);
      }
    } else if (Array.isArray(value)) value.forEach(walk);
    else if (isObject(value)) Object.values(value).forEach(walk);
  };
  walk(body);
  return roots;
}

/** Fills a checked template in with one run's field values. */
export function renderTemplate(body: unknown, fields: TemplateFields): unknown {
  const value = (name: string): TemplateValue => (isField(name) ? (fields[name] ?? null) : null);
  if (typeof body === 'string') {
    const whole = ONLY_PLACEHOLDER.exec(body);
    if (whole) return value(whole[1]);
    return body.replace(PLACEHOLDER, (_m, name: string) => {
      const v = value(name);
      return v === null ? '' : String(v);
    });
  }
  if (Array.isArray(body)) return body.map((v) => renderTemplate(v, fields));
  if (isObject(body)) return Object.fromEntries(Object.entries(body).map(([k, v]) => [k, renderTemplate(v, fields)]));
  return body;
}
