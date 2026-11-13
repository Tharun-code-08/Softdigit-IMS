import { renderTemplate, TEMPLATE_FIELDS, templateIssues, templateRoots } from './payload-template';

describe('webhook body templates', () => {
  const body = {
    invoice_no: '{{invoice.number}}',
    amount: '{{ invoice.balance }}',
    note: 'Invoice {{invoice.number}} for {{customer.name}}',
    lines: [{ ref: '{{correlationId}}' }],
    fixed: true,
    count: 3,
  };

  it('accepts known fields and refuses unknown ones, secrets, and oversized or deep bodies', () => {
    expect(templateIssues(body)).toEqual([]);
    expect(templateIssues(['x'])).toEqual([{ code: 'BAD_TEMPLATE', message: 'body must be a JSON object' }]);
    expect(templateIssues({ a: '{{invoice.amount}}' })).toEqual([expect.objectContaining({ code: 'UNKNOWN_FIELD', message: expect.stringContaining('no field "invoice.amount"') })]);
    expect(templateIssues({ key: '{{secret:API_KEY}}' })).toEqual([expect.objectContaining({ code: 'BAD_TEMPLATE', message: expect.stringContaining('refer to it in a header') })]);
    let deep: Record<string, unknown> = { leaf: 1 };
    for (let i = 0; i < 8; i += 1) deep = { d: deep };
    expect(templateIssues(deep).map((i) => i.code)).toContain('BAD_TEMPLATE');
    expect(templateIssues({ big: 'x'.repeat(9000) })[0].message).toMatch(/at most 8192/);
    expect(templateIssues({ many: Array.from({ length: 250 }, (_, i) => i) })[0].message).toMatch(/at most 200/);
  });

  it('knows which records a template reads', () => {
    expect([...templateRoots(body)].sort()).toEqual(['customer', 'invoice']);
    expect([...templateRoots({ ref: '{{correlationId}}' })]).toEqual([]);
  });

  it('keeps a lone field typed, fills fields into text, and leaves everything else as it is', () => {
    expect(
      renderTemplate(body, { 'invoice.number': 'INV-7', 'invoice.balance': 41.5, 'customer.name': 'Acme', correlationId: 'c-1' }),
    ).toEqual({ invoice_no: 'INV-7', amount: 41.5, note: 'Invoice INV-7 for Acme', lines: [{ ref: 'c-1' }], fixed: true, count: 3 });
    // A field with no value is null on its own, and empty inside text.
    expect(renderTemplate({ a: '{{customer.email}}', b: 'mail: {{customer.email}}' }, {})).toEqual({ a: null, b: 'mail: ' });
  });

  it('lists every field it accepts', () => {
    for (const field of Object.keys(TEMPLATE_FIELDS)) expect(templateIssues({ v: `{{${field}}}` })).toEqual([]);
  });
});
