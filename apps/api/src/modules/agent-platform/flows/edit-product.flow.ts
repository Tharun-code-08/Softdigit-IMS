import { FLOW_JSON_VERSION } from './add-product.flow';
import { completeFooter, dropdown, optionList, text, textInput, type FlowOption } from './flow-json-builders';

/**
 * The "Edit product" form as WhatsApp Flow JSON, endpoint-free like Add Product (see add-product.flow.ts for why). The product
 * being edited is never a field of the form: its id lives in the session, so the form cannot be pointed at another product.
 * The heading says which product it is, and every field starts at the product's current value; what the person leaves alone stays.
 */
export const EDIT_PRODUCT_FLOW = 'edit_product';
export const EDIT_PRODUCT_SCREEN = 'EDIT_PRODUCT';

/** The values the form sends back, by the name of the field. */
export const EDIT_PRODUCT_FIELDS = ['name', 'category', 'brand', 'selling_price', 'purchase_price', 'gst_rate', 'hsn_code', 'status'] as const;
export type EditProductField = (typeof EDIT_PRODUCT_FIELDS)[number];

/** The two states a product can be put in from here. Inactive hides it from lists and new documents; its stock and history stay. */
export const STATUS_OPTIONS: FlowOption[] = [
  { id: 'active', title: 'Active' },
  { id: 'inactive', title: 'Inactive (hidden)' },
];

/** What is sent with the message to fill the screen. Every key is declared in the screen's `data`. */
export type EditProductData = {
  categories: FlowOption[];
  gst_rates: FlowOption[];
  statuses: FlowOption[];
  /** "Editing Premium Basmati Rice 5kg (RICE0012)": 80 characters at most. */
  heading: string;
  init_name: string;
  init_category: string;
  init_brand: string;
  init_selling: string;
  init_purchase: string;
  init_gst: string;
  init_hsn: string;
  init_status: string;
};

export const EDIT_PRODUCT_FLOW_JSON = {
  version: FLOW_JSON_VERSION,
  screens: [
    {
      id: EDIT_PRODUCT_SCREEN,
      title: 'Edit product',
      terminal: true,
      success: true,
      data: {
        categories: optionList([{ id: 'General', title: 'General' }]),
        gst_rates: optionList([{ id: '18', title: '18%' }]),
        statuses: optionList(STATUS_OPTIONS),
        heading: text('Editing Premium Basmati Rice 5kg (RICE0012)'),
        init_name: text('Premium Basmati Rice 5kg'),
        init_category: text('General'),
        init_brand: text(''),
        init_selling: text('450'),
        init_purchase: text('380'),
        init_gst: text('18'),
        init_hsn: text(''),
        init_status: text('active'),
      },
      layout: {
        type: 'SingleColumnLayout',
        children: [
          { type: 'TextHeading', text: '${data.heading}' },
          { type: 'TextBody', text: 'Change what you need. Anything you leave alone stays as it is. You approve the change in the chat next.' },
          textInput('Product name', 'name', 'init_name', { required: true, 'input-type': 'text', 'max-chars': '120' }),
          dropdown('Category', 'category', 'categories', 'init_category', { required: true }),
          textInput('Brand (optional)', 'brand', 'init_brand', { required: false, 'input-type': 'text', 'max-chars': '60' }),
          textInput('Selling price (₹)', 'selling_price', 'init_selling', { required: true, 'input-type': 'number' }),
          textInput('Purchase price (₹)', 'purchase_price', 'init_purchase', { required: true, 'input-type': 'number' }),
          dropdown('GST rate', 'gst_rate', 'gst_rates', 'init_gst', { required: false }),
          textInput('HSN code (optional)', 'hsn_code', 'init_hsn', { required: false, 'input-type': 'text', 'max-chars': '8' }),
          dropdown('Status', 'status', 'statuses', 'init_status', { required: true }),
          completeFooter('Review changes', EDIT_PRODUCT_FIELDS),
        ],
      },
    },
  ],
};
