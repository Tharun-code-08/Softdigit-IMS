import { ADD_PRODUCT_FLOW, ADD_PRODUCT_FLOW_JSON, ADD_PRODUCT_SCREEN } from './add-product.flow';
import { checkFlowJson } from './flow-json-limits';
import { FLOW_CATALOGUE, messageData, publishedJson } from './flow-publisher';
import { INIT_VALUES, formInitData, initFields, withFormInit } from './form-init';

type Json = Record<string, any>;
const screenOf = (json: unknown) => (json as Json).screens[0] as Json;

describe('starting values in a Form, so empty required fields open without a red warning', () => {
  it('every published form is still within Meta’s documented limits', () => {
    for (const def of FLOW_CATALOGUE) expect({ key: def.key, problems: checkFlowJson(publishedJson(def)) }).toEqual({ key: def.key, problems: [] });
  });

  it('no field keeps its own init-value: all of them sit in one Form fed by data.init_values', () => {
    for (const def of FLOW_CATALOGUE) {
      const text = JSON.stringify(publishedJson(def));
      expect(text).not.toContain('"init-value"');
      const children = screenOf(publishedJson(def)).layout.children as Json[];
      const form = children.find((c) => c.type === 'Form');
      expect(form?.['init-values']).toBe(`\${data.${INIT_VALUES}}`);
      expect(children.filter((c) => c.type !== 'Form').every((c) => ['TextHeading', 'TextSubheading', 'TextBody', 'TextCaption'].includes(c.type))).toBe(true);
      expect((form?.children as Json[]).some((c) => c.type === 'Footer')).toBe(true);
    }
  });

  it('declares init_values with every field it can start, and drops the separate init keys from the data', () => {
    const screen = screenOf(withFormInit(ADD_PRODUCT_FLOW_JSON));
    const fields = initFields(screenOf(ADD_PRODUCT_FLOW_JSON));
    expect(Object.keys(screen.data[INIT_VALUES].properties).sort()).toEqual(fields.map((f) => f.field).sort());
    for (const { key } of fields) expect(screen.data[key]).toBeUndefined();
    // The editor's example keeps only values that are not empty, like a real message.
    expect(screen.data[INIT_VALUES].__example__).toMatchObject({ name: 'Premium Basmati Rice 5kg', unit: 'NOS' });
    expect(screen.data[INIT_VALUES].__example__).not.toHaveProperty('brand');
    // Lists and flags the form still reads are untouched.
    expect(screen.data.categories).toBeDefined();
    expect(screen.data.storage_visible).toBeDefined();
  });

  it('a message keeps the values it has and leaves the empty ones out', () => {
    const data = formInitData(ADD_PRODUCT_FLOW_JSON, ADD_PRODUCT_SCREEN, {
      categories: [{ id: 'General', title: 'General' }],
      init_name: 'Rice',
      init_brand: '',
      init_selling: '  ',
      init_unit: 'NOS',
      init_opening: '0',
    });
    expect(data).toEqual({ categories: [{ id: 'General', title: 'General' }], [INIT_VALUES]: { name: 'Rice', unit: 'NOS', opening_stock: '0' } });
  });

  it('the adapter’s lookup uses the form by its key, and leaves an unknown form or screen as it was', () => {
    expect(messageData(ADD_PRODUCT_FLOW, ADD_PRODUCT_SCREEN, { init_name: '' })).toEqual({ [INIT_VALUES]: {} });
    expect(messageData('not_a_form', 'X', { init_name: '' })).toEqual({ init_name: '' });
    expect(messageData(ADD_PRODUCT_FLOW, 'OTHER_SCREEN', { init_name: '' })).toEqual({ init_name: '' });
  });
});
