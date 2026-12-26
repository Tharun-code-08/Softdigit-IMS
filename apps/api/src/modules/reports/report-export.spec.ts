import { normalizeExportPayload, toCsv, toExcel } from './report-export';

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

  it('writes all headings of an Excel sheet in one row, above their values', () => {
    const cells = (excel: string) =>
      [...excel.matchAll(/<Row>(.*?)<\/Row>/g)].map(([, row]) => [...row.matchAll(/<Data ss:Type="String">(.*?)<\/Data>/g)].map(([, text]) => text));
    expect(cells(toExcel({ rows: [{ name: 'Tea', stock: 4 }, { name: 'Rice', price: 60 }] }, 'stock'))).toEqual([
      ['name', 'stock', 'price'],
      ['Tea', '4', ''],
      ['Rice', '', '60'],
    ]);
    // With more than one section the name of each stands in a row above its headings.
    expect(cells(toExcel(comparison, 'store-comparison')).slice(0, 2)).toEqual([['rows'], ['shop_id', 'shop_name', 'currency', 'net_sales', 'returns']]);
  });
});

describe('report export payload shapes', () => {
  it('exports bare-array reports (inventory, shop summary) as rows instead of "No data"', () => {
    const csv = toCsv(normalizeExportPayload([{ product_code: 'SKU-1', current_stock: 4 }]));
    expect(csv).toContain('"product_code","current_stock"');
    expect(csv).toContain('"SKU-1","4"');
  });

  it('unwraps the store comparison nesting so both of its sections export', () => {
    const csv = toCsv(normalizeExportPayload({ rows: { rows: [{ shop_id: 's1', net_sales: 10 }], valuation: [{ shop_id: 's1', valuation: 40 }] } }));
    expect(csv).toContain('# rows');
    expect(csv).toContain('# valuation');
    expect(csv).not.toBe('No data\n');
  });

  it('includes the GST totals records alongside the rate and HSN tables', () => {
    const csv = toCsv(normalizeExportPayload({
      period: { from: '2026-11-01', to: '2026-11-30' },
      outward: { invoices: 1, taxable: 200, tax: 36 },
      net: { taxable: 150, tax: 27 },
      byRate: [{ rate: 18, taxable: 200, tax: 36 }],
    }));
    expect(csv).toContain('"# outward"');
    expect(csv).toContain('"# net"');
    expect(csv).toContain('"# byRate"');
  });

  it('exports the consolidated cash and outstanding sections the page shows', () => {
    const csv = toCsv({ stores: [{ shop_id: 's1' }], cashSummary: [{ shop_id: 's1', variance: -5 }], customerOutstanding: [{ customer_id: 'c1', outstanding: 10 }] });
    expect(csv).toContain('# cashSummary');
    expect(csv).toContain('# customerOutstanding');
  });
});
