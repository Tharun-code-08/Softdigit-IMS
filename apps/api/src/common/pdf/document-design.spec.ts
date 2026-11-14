import { defaultDesign, expandText, parseDesign } from './document-design';
describe('Document design safety boundary', () => {
  it.each(['<script>alert(1)</script>', '<img src=x onerror=alert(1)>', '{{{companyName}}}', '{{unknown}}', '{{#each lines}}', '{{constructor}}'])('rejects unsafe text %s', (header) => {
    expect(() => parseDesign({ ...defaultDesign, header })).toThrow();
  });
  it.each([{ showGST: false }, { documentNumber: 'override' }, { html: '<b>unsafe</b>' }])('rejects attempts to alter protected fields %j', (extra) => {
    expect(() => parseDesign({ ...defaultDesign, ...extra })).toThrow();
  });
  it('expands reviewed vocabulary without evaluating values', () => {
    const design = parseDesign({ ...defaultDesign, footer: 'Reference {{documentNumber}} — {{companyName}}' });
    expect(expandText(design.footer, { documentNumber: 'INV/2026/001', companyName: '{{evil}}' })).toBe('Reference INV/2026/001 — {{evil}}');
  });
  it('bounds text and layout modes', () => {
    expect(() => parseDesign({ ...defaultDesign, terms: 'x'.repeat(2001) })).toThrow();
    expect(() => parseDesign({ ...defaultDesign, density: 'hidden' })).toThrow();
  });
});
