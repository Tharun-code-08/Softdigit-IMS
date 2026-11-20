import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import { integrationsApi, isRetryable } from '@/api/integrations';
import { connectionBody, parseHeaders } from './ConnectionsCard';
import { SettingsIntegrationsTab } from './SettingsIntegrationsTab';
import { SPREADSHEET, syncBody } from './SyncsCard';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
let integrationsInPlan = true;
vi.mock('@/hooks/use-subscription', () => ({ useSubscription: () => ({ data: { features: { integrations: integrationsInPlan } } }) }));
vi.mock('@/hooks/use-shops', () => ({ useShops: () => ({ data: [{ id: 's1', shopName: 'Main store' }] }) }));
vi.mock('@/api/integrations', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/integrations')>();
  return {
    ...actual,
    integrationsApi: {
      connections: vi.fn(async () => [
        {
          id: 'c1',
          name: 'shop',
          kind: 'SHOPIFY',
          baseUrl: 'https://acme.myshopify.com',
          testPath: null,
          headers: {},
          auth: { type: 'shopify_client_credentials', clientId: 'cid', clientSecret: '{{secret:SHOPIFY_SECRET}}' },
          lastTestedAt: '2026-11-09T08:00:00Z',
          lastTestOk: true,
          lastTestDetail: 'Shopify Acme (acme.myshopify.com), API 2026-10; scopes: read_products',
          lastRun: { id: 'e1', status: 'SUCCEEDED', detail: 'ok', at: '2026-11-09T08:05:00Z' },
        },
      ]),
      secrets: vi.fn(async () => [{ name: 'SHOPIFY_SECRET', version: 2, lastUsedAt: null, createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-02T00:00:00Z' }]),
      syncs: vi.fn(async () => [
        {
          id: 'y1',
          name: 'shop-stock',
          connection: 'shop',
          entity: 'stock',
          path: null,
          options: { shopId: 's1', locationId: 'gid://shopify/Location/7' },
          intervalMinutes: 15,
          enabled: true,
          version: 1,
          cursorAt: null,
          nextRunAt: '2026-11-09T08:15:00Z',
          lastRunAt: '2026-11-09T08:00:00Z',
          lastQueued: 3,
          lastDetail: 'queued 3 stock level(s)',
        },
      ]),
      executions: vi.fn(async () => [
        {
          id: 'x1',
          status: 'FAILED',
          actionType: 'shopify.inventory.sync',
          connection: 'shop',
          target: 'gid://shopify/Location/7',
          attempts: 1,
          detail: 'shopify: no Shopify variant has SKU ELEC-0001',
          retry: null,
          workflow: { key: 'sync:shop-stock', version: 1, nodeKey: 'shop-stock' },
          updatedAt: '2026-11-09T08:01:00Z',
        },
      ]),
      testConnection: vi.fn(async () => ({ ok: true, status: 200, latencyMs: 80, detail: 'Shopify Acme (acme.myshopify.com), API 2026-10; scopes: read_products' })),
      retryExecution: vi.fn(async () => ({})),
      locations: vi.fn(async () => []),
    },
  };
});

const renderTab = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <SettingsIntegrationsTab />
      </MemoryRouter>
    </QueryClientProvider>,
  );

describe('Settings → Integrations', () => {
  beforeEach(() => {
    integrationsInPlan = true;
    vi.clearAllMocks();
  });

  it("shows the company's connections, syncs, secrets and history, and tests a connection", async () => {
    renderTab();
    expect(await screen.findByText('https://acme.myshopify.com')).toBeInTheDocument();
    expect(screen.getByText('Shopify')).toBeInTheDocument();
    expect(await screen.findByText('shop-stock')).toBeInTheDocument();
    expect(screen.getByText(/queued 3 stock level\(s\)/)).toBeInTheDocument();
    expect(await screen.findByText('SHOPIFY_SECRET')).toBeInTheDocument();
    expect(await screen.findByText('shopify: no Shopify variant has SKU ELEC-0001')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Test' }));
    expect(integrationsApi.testConnection).toHaveBeenCalledWith('shop');
    expect(toast.success).toHaveBeenCalledWith('shop: Shopify Acme (acme.myshopify.com), API 2026-10; scopes: read_products');

    // A failed run can run again.
    await userEvent.click(screen.getByRole('button', { name: /Retry/ }));
    expect(integrationsApi.retryExecution).toHaveBeenCalledWith('x1');
  });

  it('on a plan without integrations, shows what is set up and offers an upgrade instead of changes', async () => {
    integrationsInPlan = false;
    renderTab();
    expect(await screen.findByText(/Integrations need a paid plan/)).toBeInTheDocument();
    expect(await screen.findByText('shop-stock')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add connection/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Run now/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Retry/ })).not.toBeInTheDocument();
  });
});

describe('what the forms send', () => {
  const smtpFields = { smtpHost: '', smtpPort: '587', smtpUser: '', smtpFrom: '', keyId: '', clientEmail: '' };
  const zohoFields = { zohoDc: 'in', organizationId: '', refreshSecret: '', ...smtpFields };

  it('a Shopify connection names its credentials in the vault, one way', () => {
    const base = { kind: 'SHOPIFY' as const, name: 'shop', baseUrl: 'https://acme.myshopify.com/', testPath: '', headers: '', clientId: ' cid ', secret: 'SHOPIFY_SECRET', keySecret: '', ...zohoFields };
    expect(connectionBody({ ...base, shopifyAuth: 'client_credentials' })).toEqual({
      kind: 'SHOPIFY',
      baseUrl: 'https://acme.myshopify.com',
      auth: { type: 'shopify_client_credentials', clientId: 'cid', clientSecret: '{{secret:SHOPIFY_SECRET}}' },
    });
    expect(connectionBody({ ...base, shopifyAuth: 'token' })).toEqual({ kind: 'SHOPIFY', baseUrl: 'https://acme.myshopify.com', headers: { 'X-Shopify-Access-Token': '{{secret:SHOPIFY_SECRET}}' } });
  });

  it('a WooCommerce connection names both parts of its REST API key in the vault', () => {
    expect(
      connectionBody({ kind: 'WOOCOMMERCE', name: 'woo', baseUrl: ' https://shop.example.com/ ', testPath: '', headers: '', shopifyAuth: 'token', clientId: '', secret: 'WOO_SECRET', keySecret: 'WOO_KEY', ...zohoFields }),
    ).toEqual({ kind: 'WOOCOMMERCE', baseUrl: 'https://shop.example.com', auth: { type: 'woocommerce_api_key', consumerKey: '{{secret:WOO_KEY}}', consumerSecret: '{{secret:WOO_SECRET}}' } });
  });

  it("a Zoho Books connection is its data centre's API root, with the OAuth secrets named in the vault", () => {
    expect(
      connectionBody({
        kind: 'ZOHO_BOOKS',
        name: 'books',
        baseUrl: '',
        testPath: '',
        headers: '',
        shopifyAuth: 'token',
        clientId: ' 1000.CID ',
        secret: 'ZOHO_SECRET',
        keySecret: '',
        zohoDc: 'com.au',
        organizationId: ' 60012345 ',
        refreshSecret: 'ZOHO_REFRESH_TOKEN',
        ...smtpFields,
      }),
    ).toEqual({
      kind: 'ZOHO_BOOKS',
      baseUrl: 'https://www.zohoapis.com.au/books/v3',
      auth: { type: 'zoho_oauth', organizationId: '60012345', clientId: '1000.CID', clientSecret: '{{secret:ZOHO_SECRET}}', refreshToken: '{{secret:ZOHO_REFRESH_TOKEN}}' },
    });
  });

  it("a mail server connection is its host and port, which says how it is secured, with the password named in the vault", () => {
    const base = { kind: 'SMTP' as const, name: 'mail', baseUrl: '', testPath: '', headers: '', shopifyAuth: 'token' as const, clientId: '', secret: 'SMTP_PASSWORD', keySecret: '', ...zohoFields, smtpHost: ' SMTP.Example.com ', smtpUser: ' billing@example.com ' };
    expect(connectionBody(base)).toEqual({
      kind: 'SMTP',
      baseUrl: 'smtp://smtp.example.com:587',
      auth: { type: 'smtp_login', username: 'billing@example.com', password: '{{secret:SMTP_PASSWORD}}' },
    });
    // Port 465 is TLS from the start; a From header only when one is given.
    expect(connectionBody({ ...base, smtpPort: '465', smtpFrom: ' Acme Billing <billing@example.com> ' })).toEqual({
      kind: 'SMTP',
      baseUrl: 'smtps://smtp.example.com:465',
      headers: { From: 'Acme Billing <billing@example.com>' },
      auth: { type: 'smtp_login', username: 'billing@example.com', password: '{{secret:SMTP_PASSWORD}}' },
    });
    expect(connectionBody({ ...base, smtpPort: '2525' })).toMatchObject({ baseUrl: 'smtp://smtp.example.com:2525' });
  });

  it("a Razorpay connection is Razorpay's API host, with its key id and the key secret named in the vault", () => {
    expect(
      connectionBody({ kind: 'RAZORPAY', name: 'razorpay', baseUrl: '', testPath: '', headers: '', shopifyAuth: 'token', clientId: '', secret: 'RAZORPAY_SECRET', keySecret: '', ...zohoFields, keyId: ' rzp_live_AbCdEf123456 ' }),
    ).toEqual({ kind: 'RAZORPAY', baseUrl: 'https://api.razorpay.com', auth: { type: 'razorpay_api_key', keyId: 'rzp_live_AbCdEf123456', keySecret: '{{secret:RAZORPAY_SECRET}}' } });
  });

  it("a Google Sheets connection is Google's Sheets API host, with the service account's email and its key file named in the vault", () => {
    expect(
      connectionBody({
        kind: 'GOOGLE_SHEETS',
        name: 'sheets',
        baseUrl: '',
        testPath: '',
        headers: '',
        shopifyAuth: 'token',
        clientId: '',
        secret: 'GOOGLE_KEY',
        keySecret: '',
        ...zohoFields,
        clientEmail: ' ims-sync@acme-books.iam.gserviceaccount.com ',
      }),
    ).toEqual({
      kind: 'GOOGLE_SHEETS',
      baseUrl: 'https://sheets.googleapis.com',
      auth: { type: 'google_service_account', clientEmail: 'ims-sync@acme-books.iam.gserviceaccount.com', privateKey: '{{secret:GOOGLE_KEY}}' },
    });
  });

  it('a REST connection takes its headers one per line', () => {
    expect(parseHeaders('Authorization: Bearer {{secret:ERP}}\n\nX-Tenant:  acme \nbroken line')).toEqual({ Authorization: 'Bearer {{secret:ERP}}', 'X-Tenant': 'acme' });
    expect(
      connectionBody({ kind: 'REST', name: 'erp', baseUrl: ' https://erp.example.com/v2 ', testPath: '/ping', headers: 'X-Key: {{secret:K}}', shopifyAuth: 'token', clientId: '', secret: '', keySecret: '', ...zohoFields }),
    ).toEqual({ kind: 'REST', baseUrl: 'https://erp.example.com/v2', testPath: '/ping', headers: { 'X-Key': '{{secret:K}}' } });
  });

  it("a sync takes options only where its entity does, and a path only to a REST connection", () => {
    const draft = {
      name: 's',
      connection: 'shop',
      intervalMinutes: '30',
      startFrom: 'all' as const,
      shopId: 's1',
      locationId: 'gid://shopify/Location/7',
      path: '/x',
      taxes: { 'intra:18': '9001' },
      shopIds: [] as string[],
      notifySms: false,
      notifyEmail: false,
      expireDays: '',
      bankAccountId: 'b1',
      spreadsheet: ' https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit ',
      sheet: '',
    };
    expect(syncBody({ ...draft, entity: 'stock' }, 'SHOPIFY')).toEqual({
      connection: 'shop',
      entity: 'stock',
      intervalMinutes: 30,
      startFrom: 'all',
      options: { shopId: 's1', locationId: 'gid://shopify/Location/7' },
    });
    expect(syncBody({ ...draft, entity: 'order' }, 'SHOPIFY')).toMatchObject({ entity: 'order', options: { shopId: 's1' } });
    expect(syncBody({ ...draft, entity: '' }, 'SHOPIFY')).toEqual({ connection: 'shop', entity: 'product', intervalMinutes: 30, startFrom: 'all' });
    expect(syncBody({ ...draft, connection: 'erp', entity: '' }, 'REST')).toEqual({ connection: 'erp', entity: 'invoice', intervalMinutes: 30, startFrom: 'all', path: '/x' });
    // A WooCommerce store keeps one stock count per product: its stock sync names only the shop.
    expect(syncBody({ ...draft, connection: 'woo', entity: '' }, 'WOOCOMMERCE')).toEqual({ connection: 'woo', entity: 'product', intervalMinutes: 30, startFrom: 'all' });
    expect(syncBody({ ...draft, connection: 'woo', entity: 'stock' }, 'WOOCOMMERCE')).toEqual({ connection: 'woo', entity: 'stock', intervalMinutes: 30, startFrom: 'all', options: { shopId: 's1' } });
    expect(syncBody({ ...draft, connection: 'woo', entity: 'order' }, 'WOOCOMMERCE')).toMatchObject({ entity: 'order', options: { shopId: 's1' } });
    expect(syncBody({ ...draft, connection: 'woo', entity: 'invoice' }, 'WOOCOMMERCE')).toEqual({ connection: 'woo', entity: 'invoice', intervalMinutes: 30, startFrom: 'all' });
    // A Zoho Books invoice sync names the Zoho tax for each GST rate.
    expect(syncBody({ ...draft, connection: 'books', entity: '' }, 'ZOHO_BOOKS')).toEqual({ connection: 'books', entity: 'invoice', intervalMinutes: 30, startFrom: 'all', options: { taxes: { 'intra:18': '9001' } } });
    expect(syncBody({ ...draft, connection: 'books', entity: '', shopIds: ['s1'] }, 'ZOHO_BOOKS')).toMatchObject({ options: { taxes: { 'intra:18': '9001' }, shopIds: ['s1'] } });
    // A Razorpay invoice sync says who Razorpay tells about each link, and how long a link stays open.
    expect(syncBody({ ...draft, connection: 'razorpay', entity: '' }, 'RAZORPAY')).toEqual({
      connection: 'razorpay',
      entity: 'invoice',
      intervalMinutes: 30,
      startFrom: 'all',
      options: { notifySms: false, notifyEmail: false },
    });
    expect(syncBody({ ...draft, connection: 'razorpay', entity: '', notifyEmail: true, expireDays: ' 30 ' }, 'RAZORPAY')).toMatchObject({ options: { notifySms: false, notifyEmail: true, expireDays: 30 } });
    // A settlement sync names its clearing bank account.
    expect(syncBody({ ...draft, connection: 'razorpay', entity: 'settlement' }, 'RAZORPAY')).toEqual({ connection: 'razorpay', entity: 'settlement', intervalMinutes: 30, startFrom: 'all', options: { bankAccountId: 'b1' } });
    // A Google Sheets sync names its spreadsheet, and its tab when not the default; stock and products name a shop.
    expect(syncBody({ ...draft, connection: 'sheets', entity: '' }, 'GOOGLE_SHEETS')).toEqual({
      connection: 'sheets',
      entity: 'invoice',
      intervalMinutes: 30,
      startFrom: 'all',
      options: { spreadsheet: 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit' },
    });
    expect(syncBody({ ...draft, connection: 'sheets', entity: 'product', sheet: ' Catalogue ' }, 'GOOGLE_SHEETS')).toMatchObject({ options: { sheet: 'Catalogue', shopId: 's1' } });
    expect(syncBody({ ...draft, connection: 'sheets', entity: 'stock' }, 'GOOGLE_SHEETS')).toMatchObject({ options: { shopId: 's1' } });
    expect(SPREADSHEET.test('1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789')).toBe(true);
    expect(SPREADSHEET.test('https://evil.example/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789')).toBe(false);
    // A payment sync reads Razorpay: it takes no options.
    expect(syncBody({ ...draft, connection: 'razorpay', entity: 'payment', notifyEmail: true }, 'RAZORPAY')).toEqual({ connection: 'razorpay', entity: 'payment', intervalMinutes: 30, startFrom: 'all' });
  });

  it('only a run that failed or gave up can run again', () => {
    expect(isRetryable({ status: 'FAILED', retry: null })).toBe(true);
    expect(isRetryable({ status: 'RETRYING', retry: { attempts: 6, nextAttemptAt: null, gaveUp: true } })).toBe(true);
    expect(isRetryable({ status: 'RETRYING', retry: { attempts: 2, nextAttemptAt: '2026-11-09T08:00:00Z', gaveUp: false } })).toBe(false);
    expect(isRetryable({ status: 'SUCCEEDED', retry: null })).toBe(false);
  });
});
