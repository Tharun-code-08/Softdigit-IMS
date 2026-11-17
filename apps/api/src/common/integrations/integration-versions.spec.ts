import { SHOPIFY_API_VERSION } from './shopify/shopify-admin';
import { WOO_API_PATH } from './woocommerce/woocommerce-rest';
import { ZOHO_BOOKS_API_VERSION, ZOHO_BOOKS_URL } from './zoho/zoho-books';
import { RAZORPAY_API_URL, razorpayUrl } from './razorpay/razorpay-api';
import { ADAPTER_API_VERSIONS, integrationVersions, isConnectorAction, WEBHOOK_VERSION_HEADER } from './integration-versions';

describe('Integration Hub versions', () => {
  it("names the hub API's version and base path, the webhook contract's, and each adapter's external API as its client pins it", () => {
    const v = integrationVersions([
      { type: 'webhook', version: 1, executable: true },
      { type: 'zoho.invoice.sync', version: 1, executable: true },
      { type: 'crm.update', version: 1, executable: true },
      { type: 'shopify.product.sync', version: 2, executable: false },
    ]);
    expect(v.api).toEqual({ version: 'v1', basePath: '/api/v1/integrations' });
    expect(v.webhook).toEqual({ version: 1, header: WEBHOOK_VERSION_HEADER });
    // Connector actions only: a webhook or an adapter's.
    expect(v.actions).toEqual([
      { type: 'webhook', version: 1, executable: true },
      { type: 'zoho.invoice.sync', version: 1, executable: true },
      { type: 'shopify.product.sync', version: 2, executable: false },
    ]);
    expect(ADAPTER_API_VERSIONS.SHOPIFY.version).toBe(SHOPIFY_API_VERSION);
    expect(WOO_API_PATH.endsWith(`/${ADAPTER_API_VERSIONS.WOOCOMMERCE.version}`)).toBe(true);
    expect(ZOHO_BOOKS_URL.test(`https://www.zohoapis.in/books/${ZOHO_BOOKS_API_VERSION}`)).toBe(true);
    expect(razorpayUrl('/payments')).toBe(`${RAZORPAY_API_URL}/${ADAPTER_API_VERSIONS.RAZORPAY.version}/payments`);
  });

  it('knows a connector action by its type', () => {
    expect(['webhook', 'shopify.orders.import', 'woocommerce.invoice.sync', 'zoho.invoice.sync', 'smtp.send', 'razorpay.payment-link.sync'].every(isConnectorAction)).toBe(true);
    expect(['crm.update', 'pdf.generate', 'webhooks', 'zoho'].some(isConnectorAction)).toBe(false);
  });
});
