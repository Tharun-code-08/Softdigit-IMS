import { finalizeEmailHtml, mergeTemplateContent } from './email-template.renderer';

describe('finalizeEmailHtml', () => {
  it('sanitises a body fragment and wraps it in the layout', () => {
    const html = finalizeEmailHtml('<p>Hi</p><script>alert(1)</script><img src="x" onerror="alert(2)">', 'Invoice', 'Acme');
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('<p>Hi</p>');
    expect(html).not.toMatch(/alert|onerror/);
    expect(html).toContain('Invoice');
  });

  it('sanitises the body of a full document and re-wraps it instead of passing it through', () => {
    const doc =
      '<!doctype html><html><head><meta http-equiv="refresh" content="0;url=https://evil"><script>alert(1)</script></head>' +
      '<body onload="alert(2)"><p>Custom body</p><iframe src="https://evil"></iframe></body></html>';
    const html = finalizeEmailHtml(doc, 'Invoice', 'Acme');
    expect(html).toContain('<p>Custom body</p>');
    expect(html).not.toMatch(/alert|iframe|refresh|https:\/\/evil/);
    // Standard layout is applied (brand label and footer from the wrapper).
    expect(html).toContain('SoftdigitIMS');
    expect(html).toContain('All rights reserved.');
  });

  it('passes trusted full documents through unchanged', () => {
    const doc = '<!DOCTYPE html><html><body><p>Code owned</p></body></html>';
    expect(finalizeEmailHtml(doc, 'T', 'C', { trusted: true })).toBe(doc);
  });
});

describe('mergeTemplateContent', () => {
  const base = { subject: 'Default', text: 'Default text', html: '<p>Default</p>' };

  it('sanitises tenant overrides while keeping substituted placeholders', () => {
    const out = mergeTemplateContent({
      ...base,
      overrides: {
        bodyHtml:
          '<p>Dear {{customer_name}}</p><a href="{{portal_url}}" onclick="x()">Open</a><script>steal()</script>',
      },
      context: { customer_name: 'Ann <b>&</b>', portal_url: 'https://portal.example.com/q?a=1&b=2' },
      templateId: 'invoice_created',
    });
    expect(out.html).toContain('<p>Dear Ann &lt;b&gt;&amp;&lt;/b&gt;</p>');
    expect(out.html).toContain(
      '<a href="https://portal.example.com/q?a=1&amp;b=2" rel="noopener noreferrer">Open</a>',
    );
    expect(out.html).not.toMatch(/steal|onclick/);
  });

  it('drops a script-capable URL supplied through a placeholder value', () => {
    const out = mergeTemplateContent({
      ...base,
      overrides: { bodyHtml: '<a href="{{portal_url}}">Open</a>' },
      context: { portal_url: 'javascript:alert(1)' },
    });
    expect(out.html).not.toMatch(/javascript/i);
    expect(out.html).toContain('<a rel="noopener noreferrer">Open</a>');
  });

  it('sanitises a stored full-document override and re-wraps it', () => {
    const out = mergeTemplateContent({
      ...base,
      overrides: { bodyHtml: '<html><body><p>Hello {{company_name}}</p><script>x()</script></body></html>' },
      context: { company_name: 'Acme' },
      templateId: 'invoice_created',
    });
    expect(out.html).toContain('<p>Hello Acme</p>');
    expect(out.html).not.toContain('<script');
    expect(out.html).toContain('SoftdigitIMS');
  });

  it('uses the trusted code default when there is no override', () => {
    const out = mergeTemplateContent({ ...base, html: '<p class="x">Default {{a}}</p>', context: { a: '1' } });
    expect(out.html).toContain('<p class="x">Default 1</p>');
    expect(out.subject).toBe('Default');
  });
});
