/**
 * The "Add product" form as WhatsApp Flow JSON (Meta's WhatsApp Flows). It is an endpoint-free flow, as Meta advises when
 * live data is not needed while the form is open: the options (categories, units, GST rates, warehouses and each
 * warehouse's storage locations) and any starting values are put into the message when it is sent, and the form is
 * answered by an ordinary webhook message (`nfm_reply`). There is no public endpoint to host or encrypt for.
 *
 * What the screen does:
 * - Category, unit, GST rate and warehouse are dropdowns over the company's own records, filled when sent.
 * - Choosing a warehouse repopulates the storage location dropdown with that warehouse's locations (`update_data`,
 *   Flow JSON 6.0 and later): each warehouse option carries its own locations. A warehouse with one location needs no
 *   question, so the dropdown is hidden; with several, it is shown and required.
 * - Name, brand, prices, HSN code and opening stock are text and number inputs, validated again on the server.
 * - Finishing the form (`complete`) sends every value back with the flow token, which the server looks up.
 *
 * Meta's limits (labels 20 characters, option titles 30, 200 options a dropdown, 50 components a screen, footer label
 * 35, headings 80) are checked by `flow-json-limits.ts` in this folder's spec, and again by the publish script.
 */

/** Which form this is, as kept in a session and in the environment variable that names its Flow id. */
export const ADD_PRODUCT_FLOW = 'add_product';

/** Flow JSON version: 7.3 is the one Meta recommends for publishing; `update_data` needs 6.0 or later. */
export const FLOW_JSON_VERSION = '7.3';

export const ADD_PRODUCT_SCREEN = 'ADD_PRODUCT';

/** The values the form sends back, by the name of the field. */
export const ADD_PRODUCT_FIELDS = ['name', 'category', 'brand', 'unit', 'selling_price', 'purchase_price', 'gst_rate', 'hsn_code', 'warehouse', 'storage_location', 'opening_stock'] as const;
export type AddProductField = (typeof ADD_PRODUCT_FIELDS)[number];

/** What is sent with the message to fill the screen. Every key is declared in the screen's `data`. */
export type AddProductData = {
  categories: FlowOption[];
  units: FlowOption[];
  gst_rates: FlowOption[];
  warehouses: Array<FlowOption & { 'on-select-action': { name: 'update_data'; payload: StorageUpdate } }>;
  storage_locations: FlowOption[];
  storage_visible: boolean;
  storage_required: boolean;
  /** Starting values (an empty string leaves a field empty). Dropdown values must be ids from the lists above. */
  init_name: string;
  init_category: string;
  init_brand: string;
  init_unit: string;
  init_selling: string;
  init_purchase: string;
  init_gst: string;
  init_hsn: string;
  init_warehouse: string;
  init_storage: string;
  init_opening: string;
};

export type FlowOption = { id: string; title: string; description?: string };

/** What choosing a warehouse does to the storage location dropdown. */
export type StorageUpdate = { storage_locations: FlowOption[]; storage_visible: boolean; storage_required: boolean };

const optionList = (example: FlowOption[]) => ({ type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, title: { type: 'string' } } }, __example__: example });
const text = (example: string) => ({ type: 'string', __example__: example });
const flag = (example: boolean) => ({ type: 'boolean', __example__: example });

const noStorage: StorageUpdate = { storage_locations: [{ id: 'none', title: 'No storage location' }], storage_visible: false, storage_required: false };

/** Example data for the editor and validators; never shown to a person. */
const EXAMPLE_LOCATIONS: FlowOption[] = [
  { id: 'MAIN', title: 'Main rack' },
  { id: 'COLD', title: 'Cold room' },
];

const input = (label: string, name: AddProductField, init: string, extra: Record<string, unknown> = {}) => ({
  type: 'TextInput',
  label,
  name,
  'init-value': `\${data.${init}}`,
  ...extra,
});

const dropdown = (label: string, name: AddProductField, source: string, init: string, extra: Record<string, unknown> = {}) => ({
  type: 'Dropdown',
  label,
  name,
  'data-source': `\${data.${source}}`,
  'init-value': `\${data.${init}}`,
  ...extra,
});

export const ADD_PRODUCT_FLOW_JSON = {
  version: FLOW_JSON_VERSION,
  screens: [
    {
      id: ADD_PRODUCT_SCREEN,
      title: 'Add product',
      terminal: true,
      success: true,
      data: {
        categories: optionList([{ id: 'General', title: 'General' }]),
        units: optionList([{ id: 'NOS', title: 'Nos' }]),
        gst_rates: optionList([{ id: '18', title: '18%' }]),
        warehouses: {
          type: 'array',
          items: { type: 'object', properties: { id: { type: 'string' }, title: { type: 'string' } } },
          __example__: [
            { id: 'warehouse-1', title: 'Main warehouse', 'on-select-action': { name: 'update_data', payload: { storage_locations: EXAMPLE_LOCATIONS, storage_visible: true, storage_required: true } } },
            { id: 'warehouse-2', title: 'Shop floor', 'on-select-action': { name: 'update_data', payload: noStorage } },
          ],
        },
        storage_locations: optionList(EXAMPLE_LOCATIONS),
        storage_visible: flag(true),
        storage_required: flag(true),
        init_name: text('Premium Basmati Rice 5kg'),
        init_category: text('General'),
        init_brand: text(''),
        init_unit: text('NOS'),
        init_selling: text('450'),
        init_purchase: text('380'),
        init_gst: text('18'),
        init_hsn: text(''),
        init_warehouse: text('warehouse-1'),
        init_storage: text('MAIN'),
        init_opening: text('0'),
      },
      layout: {
        type: 'SingleColumnLayout',
        children: [
          { type: 'TextHeading', text: 'Complete product details' },
          { type: 'TextBody', text: 'Review what I filled in and choose the rest. You approve it in the chat next.' },
          input('Product name', 'name', 'init_name', { required: true, 'input-type': 'text', 'max-chars': '120' }),
          dropdown('Category', 'category', 'categories', 'init_category', { required: true }),
          input('Brand (optional)', 'brand', 'init_brand', { required: false, 'input-type': 'text', 'max-chars': '60' }),
          dropdown('Unit', 'unit', 'units', 'init_unit', { required: true }),
          input('Selling price (₹)', 'selling_price', 'init_selling', { required: true, 'input-type': 'number' }),
          input('Purchase price (₹)', 'purchase_price', 'init_purchase', { required: true, 'input-type': 'number' }),
          dropdown('GST rate', 'gst_rate', 'gst_rates', 'init_gst', { required: true }),
          input('HSN code (optional)', 'hsn_code', 'init_hsn', { required: false, 'input-type': 'text', 'max-chars': '8' }),
          dropdown('Warehouse', 'warehouse', 'warehouses', 'init_warehouse', { required: true }),
          dropdown('Storage location', 'storage_location', 'storage_locations', 'init_storage', { required: '${data.storage_required}', visible: '${data.storage_visible}' }),
          input('Opening stock', 'opening_stock', 'init_opening', { required: false, 'input-type': 'number', 'helper-text': 'Leave 0 if none has arrived yet' }),
          {
            type: 'Footer',
            label: 'Review product',
            'on-click-action': {
              name: 'complete',
              payload: Object.fromEntries(ADD_PRODUCT_FIELDS.map((field) => [field, `\${form.${field}}`])),
            },
          },
        ],
      },
    },
  ],
};

export { noStorage as NO_STORAGE };
