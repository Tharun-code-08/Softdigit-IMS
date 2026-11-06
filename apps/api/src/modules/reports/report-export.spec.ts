import { toCsv, toExcel } from './report-export';

describe('report export', () => {
  const comparison = {
    rows: [
      { shop_id: 's1', shop_name: 'Store A', currency: 'INR', net_sales: 1000, returns: 0 },
      { shop_id: 's2', shop_name: 'Store B', currency: 'USD', net_sales: 250.5, returns: 10.25 },
    ],
    valuation: [{ shop_id: 's1', valuation: 4000, low_stock_count: 2 }],
  };

  it('exports every authorized section with quoted, formula-safe CSV', () => {
    const csv = toCsv(comparison);
    expect(csv).toContain('# rows');
    expect(csv).toContain('"Store A"');
    expect(csv).toContain('"250.5"');
    expect(csv).toContain('# valuation');
    expect(csv.split('\n').length).toBeGreaterThan(4);
  });

  it('types every Excel cell as a string so text formulas cannot execute', () => {
    const excel = toExcel({ rows: [{ note: '=CMD()' }] }, 'test');
    expect(excel).toContain('<Data ss:Type="String">=CMD()</Data>');
  });

  it.each(['+2', '@x', '-2', '  =risky'])('neutralizes text-prefix cells in CSV: %s', (value) => {
    const csv = toCsv({ rows: [{ note: value }] });
    expect(csv).toContain('"\'');
  });

  it('exports scalars-only payloads as summary pairs without inventing rows', () => {
    const csv = toCsv({ salesValue: 42, ok: true, nested: { a: 1 }, list: [{ x: 1 }] });
    expect(csv).toContain('"salesValue","42"');
    expect(csv).toContain('"# list"');
    expect(csv).toContain('"# summary"');
  });

  it('builds one or many worksheets with escaped XML text', () => {
    const single = toExcel(comparison, 'store-comparison');
    expect(single).toContain('<Worksheet ss:Name="store-comparison-rows"');
    expect(single).toContain('<Worksheet ss:Name="store-comparison-valuation"');
    const hostile = toExcel({ rows: [{ label: '<script> & "x"' }] }, 'type');
    expect(hostile).toContain('&lt;script&gt; &amp; &quot;x&quot;');
    expect(toExcel({ rows: [] }, 'type')).toContain('No data');
  });
});
