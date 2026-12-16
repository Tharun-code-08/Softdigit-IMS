import { hasToolCallMarkup } from './tool-markup';

describe('hasToolCallMarkup', () => {
  it.each([
    // What the phone showed.
    '< | DSML | function_calls',
    '<｜DSML｜function_calls>',
    '<｜DSML｜invoke name="list_warehouses">',
    '<|DSML|parameter name="query">main</|DSML|parameter>',
    // DeepSeek V3 / R1 and others.
    '<｜tool▁calls▁begin｜><｜tool▁call▁begin｜>function<｜tool▁sep｜>check_stock',
    '<function_calls>\n<invoke name="check_stock">',
    '<function_calls>',
    '<invoke name="check_stock">',
    '<tool_call>{"name":"check_stock"}</tool_call>',
    'Let me check:\n\n<FUNCTION_CALLS>',
  ])('finds a tool call written as text: %s', (text) => {
    expect(hasToolCallMarkup(text)).toBe(true);
  });

  it.each([
    '',
    'There are 42 pens in stock.',
    'Draft #18: New products draft. Tap Approve to confirm.',
    'Your function calls report is ready.',
    'Total: 5 < 10 and 3 | 4',
    'The invoice name is "Acme" and the tool you want is in Settings.',
  ])('leaves an ordinary reply alone: %s', (text) => {
    expect(hasToolCallMarkup(text)).toBe(false);
  });

  it('handles missing text', () => {
    expect(hasToolCallMarkup(null)).toBe(false);
    expect(hasToolCallMarkup(undefined)).toBe(false);
  });
});
