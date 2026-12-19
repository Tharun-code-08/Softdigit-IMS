import { ADD_PRODUCT_FIELDS, ADD_PRODUCT_FLOW_JSON, ADD_PRODUCT_SCREEN, FLOW_JSON_VERSION } from './add-product.flow';
import { FLOW_LIMITS, checkFlowJson, optionTitle } from './flow-json-limits';

const clone = () => JSON.parse(JSON.stringify(ADD_PRODUCT_FLOW_JSON));

describe('the Add product flow keeps to Meta’s documented limits', () => {
  it('has no violations', () => {
    expect(checkFlowJson(ADD_PRODUCT_FLOW_JSON)).toEqual([]);
  });

  it('is an endpoint-free flow: no data endpoint, no routing model, no data_exchange', () => {
    const text = JSON.stringify(ADD_PRODUCT_FLOW_JSON);
    expect(ADD_PRODUCT_FLOW_JSON).not.toHaveProperty('data_api_version');
    expect(ADD_PRODUCT_FLOW_JSON).not.toHaveProperty('routing_model');
    expect(text).not.toContain('data_exchange');
    expect(text).not.toContain('endpoint');
  });

  it('uses a Flow JSON version that supports update_data (6.0 or later) and that Meta lists for publishing', () => {
    const [major] = FLOW_JSON_VERSION.split('.').map(Number);
    expect(major).toBeGreaterThanOrEqual(6);
    expect(['6.0', '6.1', '6.2', '6.3', '7.0', '7.1', '7.2', '7.3']).toContain(FLOW_JSON_VERSION);
  });

  it('is one terminal screen that completes with every field, by the name the server reads', () => {
    expect(ADD_PRODUCT_FLOW_JSON.screens).toHaveLength(1);
    const screen = ADD_PRODUCT_FLOW_JSON.screens[0]!;
    expect(screen).toMatchObject({ id: ADD_PRODUCT_SCREEN, terminal: true, success: true });
    const footer = screen.layout.children.find((c) => c.type === 'Footer') as { label: string; 'on-click-action': { name: string; payload: Record<string, string> } };
    expect(footer['on-click-action'].name).toBe('complete');
    expect(Object.keys(footer['on-click-action'].payload)).toEqual([...ADD_PRODUCT_FIELDS]);
    for (const [field, value] of Object.entries(footer['on-click-action'].payload)) expect(value).toBe(`\${form.${field}}`);
  });

  it('every dropdown the product needs is a dropdown, and the numbers are number inputs', () => {
    const children = ADD_PRODUCT_FLOW_JSON.screens[0]!.layout.children as Array<{ type: string; name?: string; 'input-type'?: string }>;
    const byName = new Map(children.filter((c) => c.name).map((c) => [c.name, c]));
    for (const name of ['category', 'unit', 'gst_rate', 'warehouse', 'storage_location']) expect(byName.get(name)?.type).toBe('Dropdown');
    for (const name of ['selling_price', 'purchase_price', 'opening_stock']) expect(byName.get(name)).toMatchObject({ type: 'TextInput', 'input-type': 'number' });
    for (const name of ['name', 'brand', 'hsn_code']) expect(byName.get(name)).toMatchObject({ type: 'TextInput', 'input-type': 'text' });
  });

  it('a warehouse carries its storage locations, and the storage dropdown follows what it says', () => {
    const screen = ADD_PRODUCT_FLOW_JSON.screens[0]!;
    const warehouses = (screen.data.warehouses as { __example__: Array<{ 'on-select-action': { name: string; payload: Record<string, unknown> } }> }).__example__;
    for (const w of warehouses) {
      expect(w['on-select-action'].name).toBe('update_data');
      expect(Object.keys(w['on-select-action'].payload).sort()).toEqual(['storage_locations', 'storage_required', 'storage_visible']);
    }
    const storage = screen.layout.children.find((c) => (c as { name?: string }).name === 'storage_location') as Record<string, string>;
    expect(storage['data-source']).toBe('${data.storage_locations}');
    expect(storage.visible).toBe('${data.storage_visible}');
    expect(storage.required).toBe('${data.storage_required}');
  });
});

describe('checkFlowJson catches what Meta documents as a limit', () => {
  const messages = (flow: unknown) => checkFlowJson(flow).map((v) => v.message);

  it('a length limit written as text, which Meta refused on upload', () => {
    const flow = clone();
    const field = flow.screens[0].layout.children.find((c: { name?: string }) => c.name === 'name');
    field['max-chars'] = '120';
    expect(messages(flow)).toContain('max-chars must be a number');
    field['max-chars'] = '${data.limit}';
    expect(messages(flow)).not.toContain('max-chars must be a number');
  });

  it('a label that says optional on a field WhatsApp already marks "(Optional)"', () => {
    const flow = clone();
    const children = flow.screens[0].layout.children;
    const brand = children.find((c: { name?: string }) => c.name === 'brand');
    brand.label = 'Brand (optional)';
    expect(messages(flow)).toContain('label "Brand (optional)" says optional; WhatsApp adds "(Optional)" itself');
    brand.required = true;
    expect(messages(flow).join(' | ')).not.toMatch(/says optional/);
  });

  it('a label over 20 characters, a footer over 35, a heading over 80', () => {
    const flow = clone();
    const children = flow.screens[0].layout.children;
    children.find((c: { name?: string }) => c.name === 'brand').label = 'A label that is far too long';
    children.find((c: { type: string }) => c.type === 'Footer').label = 'x'.repeat(36);
    children.find((c: { type: string }) => c.type === 'TextHeading').text = 'x'.repeat(81);
    const found = messages(flow).join(' | ');
    expect(found).toMatch(/label "A label that is far too long" is 28 characters; at most 20/);
    expect(found).toMatch(/footer label is 36 characters; at most 35/);
    expect(found).toMatch(/heading is 81 characters; at most 80/);
  });

  it('more than 50 components on a screen', () => {
    const flow = clone();
    for (let i = 0; i < 45; i += 1) flow.screens[0].layout.children.unshift({ type: 'TextBody', text: `line ${i}` });
    expect(messages(flow).join(' ')).toMatch(/\d+ components; at most 50 a screen/);
  });

  it('a dropdown example with 201 options, an option title over 30, a repeated or missing id', () => {
    const flow = clone();
    flow.screens[0].data.categories.__example__ = Array.from({ length: 201 }, (_, i) => ({ id: `c${i}`, title: `Cat ${i}` }));
    expect(messages(flow).join(' ')).toMatch(/201 options; a dropdown holds at most 200/);
    flow.screens[0].data.units.__example__ = [{ id: 'a', title: 'x'.repeat(31) }, { id: 'a', title: 'ok' }, { title: 'no id' }];
    const found = messages(flow).join(' | ');
    expect(found).toMatch(/is 31 characters; at most 30/);
    expect(found).toMatch(/id "a" is used twice/);
    expect(found).toMatch(/an option needs an id/);
  });

  it('a reference to data that is not declared, or to a field that does not exist', () => {
    const flow = clone();
    delete flow.screens[0].data.init_brand;
    flow.screens[0].layout.children.find((c: { type: string }) => c.type === 'Footer')['on-click-action'].payload.extra = '${form.nothing}';
    const found = messages(flow).join(' | ');
    expect(found).toContain('${data.init_brand} is used but not declared');
    expect(found).toContain('${form.nothing} is used but there is no field named nothing');
  });

  it('an option that updates data the screen does not declare', () => {
    const flow = clone();
    flow.screens[0].data.warehouses.__example__[0]['on-select-action'].payload.mystery = 1;
    expect(messages(flow).join(' ')).toMatch(/updates "mystery", which the screen does not declare/);
  });

  it('data without an __example__, a terminal screen without a Footer, the reserved SUCCESS id, duplicate field names', () => {
    const flow = clone();
    delete flow.screens[0].data.units.__example__;
    flow.screens[0].id = 'SUCCESS';
    flow.screens[0].layout.children = flow.screens[0].layout.children.filter((c: { type: string }) => c.type !== 'Footer');
    flow.screens[0].layout.children.push({ type: 'TextInput', label: 'Again', name: 'name' });
    const found = messages(flow).join(' | ');
    expect(found).toContain('__example__ is required');
    expect(found).toContain('a terminal screen needs a Footer');
    expect(found).toContain('SUCCESS is reserved');
    expect(found).toContain('field name "name" is used twice');
  });

  it('is not fooled by something that is not a flow', () => {
    expect(checkFlowJson(null)).toEqual([{ path: '', message: 'the Flow JSON is not an object' }]);
    expect(messages({})).toEqual(expect.arrayContaining(['version is required', 'at least one screen is required']));
  });
});

describe('optionTitle', () => {
  it('keeps a short title, and cuts a long one to what a dropdown shows', () => {
    expect(optionTitle('  Rice & Grains ')).toBe('Rice & Grains');
    const cut = optionTitle('Fast moving consumer goods and household items');
    expect(cut.length).toBeLessThanOrEqual(FLOW_LIMITS.optionTitle);
    expect(cut.endsWith('…')).toBe(true);
  });
});

describe('checkFlowJson: other named fields', () => {
  const screen = (children: unknown[]) => ({ version: '7.3', screens: [{ id: 'A', terminal: true, data: { init: { type: 'string', __example__: 'x' } }, layout: { type: 'SingleColumnLayout', children: [...children, { type: 'Footer', label: 'Go', 'on-click-action': { name: 'complete', payload: {} } }] } }] });

  it('lets a payload refer to a date picker or a radio group by name, and still flags a name that is not there', () => {
    const ok = screen([
      { type: 'DatePicker', label: 'Date', name: 'when', 'init-value': '${data.init}' },
      { type: 'RadioButtonsGroup', label: 'Choice', name: 'pick', 'data-source': [{ id: 'a', title: 'A' }] },
      { type: 'TextBody', text: '${form.when} ${form.pick}' },
    ]);
    expect(checkFlowJson(ok)).toEqual([]);
    const missing = screen([{ type: 'TextBody', text: '${form.nothing}' }]);
    expect(checkFlowJson(missing).map((v) => v.message)).toEqual(['${form.nothing} is used but there is no field named nothing']);
  });

  it('flags two of these fields with one name', () => {
    const twice = screen([
      { type: 'DatePicker', label: 'A', name: 'x' },
      { type: 'RadioButtonsGroup', label: 'B', name: 'x', 'data-source': [{ id: 'a', title: 'A' }] },
    ]);
    expect(checkFlowJson(twice).map((v) => v.message)).toContain('field name "x" is used twice');
  });
});
