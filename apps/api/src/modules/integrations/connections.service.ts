import { aKind } from '../../common/integrations/connection-kinds';
import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, Prisma } from '@prisma/client';
import type { Redis } from 'ioredis';
import type { ConnectionBearer } from '../../common/workflow-engine/plugins/action-registry';
import { createHash } from 'crypto';
import { performance } from 'perf_hooks';
import { REDIS_CLIENT } from '../../common/cache/redis.provider';
import { requireTenantCompanyId } from '../../common/config/config-resolver.service';
import { assertIntegrationLimit, connectionLimit } from '../../common/integrations/integration-limits';
import { limitsFor, loadLimitOverride } from '../../common/plans/plan-override';
import { SHOPIFY_API_VERSION, SHOPIFY_STORE_URL, SHOPIFY_TOKEN_HEADER, ShopifyError, shopifyGraphql, type ShopifyAccess } from '../../common/integrations/shopify/shopify-admin';
import { listLocations } from '../../common/integrations/shopify/shopify-catalog';
import { parseMailAddress, parseSmtpUrl, SmtpError, smtpUrl, smtpVerify, type SmtpAccess, type SmtpDeps } from '../../common/integrations/smtp/smtp-client';
import { WOO_API_PATH, WooError, wooStoreSummary, type WooAccess } from '../../common/integrations/woocommerce/woocommerce-rest';
import { RAZORPAY_API_URL, RazorpayError, razorpayKeyCheck, type RazorpayAccess } from '../../common/integrations/razorpay/razorpay-api';
import { GOOGLE_SHEETS_API_URL, type GoogleSheetsAccess } from '../../common/integrations/google-sheets/google-sheets-api';
import { ZOHO_BOOKS_URL, zohoAccountsUrl, ZohoError, zohoOrganizations, type ZohoAccess } from '../../common/integrations/zoho/zoho-books';
import { zohoTaxes, type ZohoTax } from '../../common/integrations/zoho/zoho-invoices';
import { assertAllowedUrl, EgressBlockedError, egressPolicyFromEnv, safeRequest, type SafePostDeps } from '../../common/net/safe-egress';
import type { RequestUser } from '../../common/types/request-user';
import { assertMayRedirectSyncs } from '../../common/integrations/sync-permissions';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { plaintextCredentialFindings, resolveSecretRefs, SECRET_NAME, SecretVaultService } from '../secret-vault/secret-vault.service';
import {
  bearerToken,
  ConnectionAuthError,
  googleServiceAccountToken,
  OAuthTokenCache,
  OAuthTokenError,
  SECRET_REF_ONLY,
  shopifyAccessToken,
  validateConnectionAuth,
  zohoAccessToken,
  zohoExchangeGrant,
  type ConnectionAuth,
  type SmtpLogin,
  type ZohoOAuth,
} from './connection-auth';
import { ConnectorExecutionsService } from './connector-executions.service';

/** Connection tests a company may run per minute (env CONNECTION_TEST_LIMIT_PER_MINUTE, default 5). */
export function connectionTestLimit(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.CONNECTION_TEST_LIMIT_PER_MINUTE ?? 5);
  return Number.isInteger(n) && n > 0 ? n : 5;
}

/**
 * What a connection talks to. REST: any HTTPS API, reached by webhooks and syncs.
 * SHOPIFY: one Shopify store's GraphQL Admin API (#195), reached only by the
 * Shopify adapter. WOOCOMMERCE: one WooCommerce store's REST API (#195), reached
 * only by the WooCommerce adapter. ZOHO_BOOKS: one Zoho Books organization's API
 * (#195), reached only by the Zoho Books adapter. SMTP: the company's own mail server (#195),
 * reached only by the mail adapter (smtp.send). RAZORPAY: one Razorpay account's API (#195),
 * reached only by the Razorpay adapter. GOOGLE_SHEETS: a Google Cloud service account (#195), reaching
 * the spreadsheets shared with it, only through the Google Sheets adapter.
 */
export const CONNECTION_KINDS = ['REST', 'SHOPIFY', 'WOOCOMMERCE', 'ZOHO_BOOKS', 'SMTP', 'RAZORPAY', 'GOOGLE_SHEETS'] as const;
export type ConnectionKind = (typeof CONNECTION_KINDS)[number];

export type ConnectionInput = { kind?: string; baseUrl?: string; testPath?: string | null; headers?: Record<string, string>; auth?: unknown };

/** A saved connection as the connectors use it. Headers still hold {{secret:...}} references. */
export type ConnectionTarget = {
  readonly id: string;
  readonly kind: string;
  readonly baseUrl: string;
  readonly headers: Record<string, string>;
  /** A Bearer token, when a REST connection uses OAuth client credentials. */
  readonly oauth?: ConnectionBearer;
  /** The store, when the connection is a Shopify one. */
  readonly shopify?: ShopifyAccess;
  /** The store, when the connection is a WooCommerce one. */
  readonly woocommerce?: WooAccess;
  /** The organization, when the connection is a Zoho Books one. */
  readonly zohoBooks?: ZohoAccess;
  /** The mailbox, when the connection is a mail server. */
  readonly smtp?: SmtpAccess;
  /** The account, when the connection is a Razorpay one. */
  readonly razorpay?: RazorpayAccess;
  /** The service account, when the connection is a Google Sheets one. */
  readonly googleSheets?: GoogleSheetsAccess;
};

const hasAuthorizationHeader = (headers: Record<string, string> | undefined) => Object.keys(headers ?? {}).some((h) => h.toLowerCase() === 'authorization');
const tokenHeaderOf = (headers: Record<string, string> | undefined) => Object.keys(headers ?? {}).find((h) => h.toLowerCase() === SHOPIFY_TOKEN_HEADER.toLowerCase());
/** What the audit trail records of a connection's auth: its kind and endpoint, never more. */
const authSummary = (auth: Prisma.JsonValue | null | undefined) =>
  auth && typeof auth === 'object' && !Array.isArray(auth) ? { type: auth.type ?? null, tokenUrl: auth.tokenUrl ?? null } : null;
const badConnection = (message: string) => new BadRequestException({ code: 'BAD_CONNECTION', message });
/** The mail headers an SMTP connection may set, by their lower-case name. */
const SMTP_HEADERS: Readonly<Record<string, string>> = { from: 'From', 'reply-to': 'Reply-To' };
/** A stored SMTP connection's From and Reply-To, whatever case their names were given in. */
const mailHeader = (headers: Record<string, string>, name: string) => Object.entries(headers).find(([k]) => k.toLowerCase() === name)?.[1];
/** A cache key part that changes whenever the settings a token depends on do. */
const settingsKey = (...parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 16);

/** What a Shopify connection test asks: the store, and the scopes the token carries. */
const SHOPIFY_TEST_QUERY = 'query ConnectionTest { shop { name myshopifyDomain } currentAppInstallation { accessScopes { handle } } }';
export type TestResult = { ok: boolean; status: number | null; latencyMs: number; detail: string; testedAt: Date };

/** Remove anything a diagnostic must not show: the secret values used, and any query string. */
export function redact(message: string, secrets: readonly string[]): string {
  let out = message;
  // The longest first: a value that holds another is removed whole, not cut in two.
  for (const secret of [...secrets].sort((a, b) => b.length - a.length)) if (secret.length >= 4) out = out.split(secret).join('[REDACTED]');
  return out.replace(/(https?:\/\/[^\s?#]+)\?[^\s#]*/g, '$1?[REDACTED]').slice(0, 500);
}

/**
 * A tenant's connections to external systems (E17, #195). A connection holds
 * a base URL and headers, never a credential: header values may only refer to
 * vault secrets. Testing one is rate limited per company, goes through the
 * egress guard, reveals secrets only after the destination is allowed, and
 * returns redacted diagnostics.
 */
@Injectable()
export class ConnectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly vault: SecretVaultService,
    @Inject(REDIS_CLIENT) private readonly redis: Pick<Redis, 'incr' | 'expire'>,
    private readonly executions: ConnectorExecutionsService,
  ) {}

  /** Exposed for tests: the HTTP client and DNS the test and token requests use. */
  deps: SafePostDeps = {};

  /** Exposed for tests: the DNS and the mail transport an SMTP connection uses. */
  smtpDeps: SmtpDeps = {};

  /** OAuth access tokens, in this process only (see OAuthTokenCache). */
  readonly tokens = new OAuthTokenCache();

  /** The stored auth, checked; a 400 with the reason when it is not usable. */
  private parseAuth(auth: unknown): ConnectionAuth | null {
    try {
      return validateConnectionAuth(auth);
    } catch (err) {
      if (err instanceof ConnectionAuthError) throw new BadRequestException({ code: err.code, message: err.message });
      throw err;
    }
  }

  /**
   * OAuth access for an outbound call, when the connection uses it. Tokens are cached per
   * connection and auth settings: changing those drops the token, while writing a test result
   * to the row does not.
   */
  private bearerFor(row: { id: string; companyId: string; auth: Prisma.JsonValue | null }, used?: string[]): ConnectionBearer | undefined {
    const auth = row.auth ? validateConnectionAuth(row.auth) : null;
    if (auth?.type !== 'oauth2_client_credentials') return undefined;
    const cacheKey = `${row.companyId}:${row.id}:${settingsKey(auth.tokenUrl, auth.clientId, auth.clientSecret, auth.scope ?? null, auth.audience ?? null)}`;
    return {
      bearer: (purpose) =>
        bearerToken(this.tokens, { cacheKey, auth, reveal: (secret) => this.vault.reveal(secret, `${purpose} (oauth token)`), policy: egressPolicyFromEnv(), deps: this.deps, used }),
      drop: () => this.tokens.delete(cacheKey),
    };
  }

  /**
   * How the Shopify adapter reaches a Shopify connection's store: with the token the
   * client credentials grant gives (cached like an OAuth token), or with a custom app's
   * token from the vault, revealed once per use of the access.
   */
  private shopifyAccessFor(
    row: { id: string; companyId: string; baseUrl: string; headers: Prisma.JsonValue; auth: Prisma.JsonValue | null },
    used?: string[],
  ): ShopifyAccess {
    const storeUrl = row.baseUrl.replace(/\/+$/, '');
    const auth = row.auth ? validateConnectionAuth(row.auth) : null;
    if (auth?.type === 'shopify_client_credentials') {
      const cacheKey = `${row.companyId}:${row.id}:${settingsKey(storeUrl, auth.clientId, auth.clientSecret)}`;
      return {
        storeUrl,
        token: (purpose) =>
          shopifyAccessToken(this.tokens, {
            cacheKey,
            auth,
            storeUrl,
            reveal: (secret) => this.vault.reveal(secret, `${purpose} (shopify token)`),
            policy: egressPolicyFromEnv(),
            deps: this.deps,
            used,
          }),
        dropToken: () => this.tokens.delete(cacheKey),
      };
    }
    const headers = (row.headers ?? {}) as Record<string, string>;
    const header = tokenHeaderOf(headers);
    let revealed: string | undefined;
    return {
      storeUrl,
      token: async (purpose) => {
        if (!header) throw new Error('the connection has no access token');
        revealed ??= await resolveSecretRefs(headers[header], (secret) => this.vault.reveal(secret, purpose));
        used?.push(revealed);
        return revealed;
      },
    };
  }

  /**
   * How the Razorpay adapter reaches a Razorpay connection's account: with its API key, the
   * secret (and the key id, when it is a reference) revealed from the vault once per use.
   */
  private razorpayAccessFor(row: { auth: Prisma.JsonValue | null }, used?: string[]): RazorpayAccess {
    const auth = row.auth ? validateConnectionAuth(row.auth) : null;
    let revealed: Promise<{ keyId: string; keySecret: string }> | undefined;
    return {
      credentials: (purpose) => {
        if (auth?.type !== 'razorpay_api_key') return Promise.reject(new Error('the connection has no API key'));
        revealed ??= (async () => {
          const reveal = (secret: string) => this.vault.reveal(secret, purpose);
          const keyId = await resolveSecretRefs(auth.keyId, reveal);
          const keySecret = await resolveSecretRefs(auth.keySecret, reveal);
          used?.push(keySecret, Buffer.from(`${keyId}:${keySecret}`).toString('base64'));
          return { keyId, keySecret };
        })();
        return revealed;
      },
    };
  }

  /**
   * How the Google Sheets adapter reaches Google as a connection's service account: with an hour's
   * access token from its key, cached per connection and auth settings like an OAuth token.
   */
  private googleSheetsAccessFor(row: { id: string; companyId: string; auth: Prisma.JsonValue | null }, used?: string[]): GoogleSheetsAccess {
    const auth = row.auth ? validateConnectionAuth(row.auth) : null;
    const account = auth?.type === 'google_service_account' ? auth : null;
    const cacheKey = account ? `${row.companyId}:${row.id}:${settingsKey(account.clientEmail, account.privateKey)}` : '';
    return {
      clientEmail: account?.clientEmail ?? '',
      token: (purpose) => {
        if (!account) return Promise.reject(new Error('the connection has no service account'));
        return googleServiceAccountToken(this.tokens, {
          cacheKey,
          auth: account,
          reveal: (secret) => this.vault.reveal(secret, `${purpose} (google token)`),
          policy: egressPolicyFromEnv(),
          deps: this.deps,
          used,
        });
      },
      dropToken: () => this.tokens.delete(cacheKey),
    };
  }

  /**
   * How the WooCommerce adapter reaches a WooCommerce connection's store: with its REST API
   * key, both parts revealed from the vault once per use of the access.
   */
  private wooAccessFor(row: { baseUrl: string; auth: Prisma.JsonValue | null }, used?: string[]): WooAccess {
    const auth = row.auth ? validateConnectionAuth(row.auth) : null;
    let revealed: Promise<{ key: string; secret: string }> | undefined;
    return {
      storeUrl: row.baseUrl.replace(/\/+$/, ''),
      credentials: (purpose) => {
        if (auth?.type !== 'woocommerce_api_key') return Promise.reject(new Error('the connection has no API key'));
        revealed ??= (async () => {
          const reveal = (secret: string) => this.vault.reveal(secret, purpose);
          const key = await resolveSecretRefs(auth.consumerKey, reveal);
          const secret = await resolveSecretRefs(auth.consumerSecret, reveal);
          used?.push(key, secret, Buffer.from(`${key}:${secret}`).toString('base64'));
          return { key, secret };
        })();
        return revealed;
      },
    };
  }

  /**
   * How the Zoho Books adapter reaches a Zoho Books connection's organization: with an access token
   * from its refresh token, cached per connection and auth settings like an OAuth token.
   */
  private zohoAccessFor(row: { id: string; companyId: string; baseUrl: string; auth: Prisma.JsonValue | null }, used?: string[]): ZohoAccess {
    const apiRoot = row.baseUrl.replace(/\/+$/, '');
    const auth = row.auth ? validateConnectionAuth(row.auth) : null;
    const zoho = auth?.type === 'zoho_oauth' ? auth : null;
    const accountsUrl = zohoAccountsUrl(apiRoot);
    const cacheKey = zoho ? this.zohoCacheKey(row, apiRoot, zoho) : '';
    return {
      apiRoot,
      organizationId: zoho?.organizationId ?? '',
      token: (purpose) => {
        if (!zoho || !accountsUrl) return Promise.reject(new Error('the connection has no Zoho OAuth settings'));
        return zohoAccessToken(this.tokens, {
          cacheKey,
          auth: zoho,
          accountsUrl,
          reveal: (secret) => this.vault.reveal(secret, `${purpose} (zoho token)`),
          policy: egressPolicyFromEnv(),
          deps: this.deps,
          used,
        });
      },
      dropToken: () => this.tokens.delete(cacheKey),
    };
  }

  /**
   * How the mail adapter reaches an SMTP connection's mailbox: its server, who its mail is from, and
   * its sign-in, the password revealed from the vault once per use of the access.
   */
  private smtpAccessFor(row: { baseUrl: string; headers: Prisma.JsonValue; auth: Prisma.JsonValue | null }, used?: string[]): SmtpAccess {
    const auth = row.auth ? validateConnectionAuth(row.auth) : null;
    const login = auth?.type === 'smtp_login' ? auth : null;
    const headers = (row.headers ?? {}) as Record<string, string>;
    const replyTo = parseMailAddress(mailHeader(headers, 'reply-to'));
    let revealed: Promise<{ user: string; pass: string }> | undefined;
    return {
      server: parseSmtpUrl(row.baseUrl),
      // Checked when the connection was saved: its From header, else its user name, an address.
      from: parseMailAddress(mailHeader(headers, 'from')) ?? { address: login?.username ?? '' },
      ...(replyTo ? { replyTo } : {}),
      credentials: (purpose) => {
        if (!login) return Promise.reject(new Error('the connection has no sign-in'));
        revealed ??= (async () => {
          const pass = await resolveSecretRefs(login.password, (secret) => this.vault.reveal(secret, purpose));
          // As the session carries it: in base64 for AUTH PLAIN and AUTH LOGIN, and plain. The longest
          // first, so one form is not cut out of another and its rest left showing.
          used?.push(Buffer.from(`\0${login.username}\0${pass}`).toString('base64'), Buffer.from(pass).toString('base64'), pass);
          return { user: login.username, pass };
        })();
        return revealed;
      },
    };
  }

  /**
   * A mail server connection: its address, smtp://host:587 or smtps://host:465, its sign-in with the
   * password in the vault, and who its mail is from. Returns the settings as they are stored.
   */
  private validateSmtp(input: { baseUrl?: string; testPath?: string | null; headers?: Record<string, string>; auth?: unknown }): { baseUrl: string; headers: Record<string, string> } {
    let baseUrl: string;
    try {
      baseUrl = smtpUrl(parseSmtpUrl(input.baseUrl));
    } catch (err) {
      throw badConnection((err as Error).message);
    }
    if (input.testPath != null) throw badConnection('A mail server connection has no testPath: its test signs in and sends nothing');
    const auth = input.auth as ConnectionAuth | null | undefined;
    if (!auth) throw badConnection('Give the sign-in: auth { type: "smtp_login", username, password: "{{secret:NAME}}" }');
    if (auth.type !== 'smtp_login') throw new BadRequestException({ code: 'BAD_AUTH', message: 'A mail server connection\'s auth.type is "smtp_login"' });
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(input.headers ?? {})) {
      const header = SMTP_HEADERS[name.toLowerCase()];
      if (!header) throw badConnection(`A mail server connection takes no header but From and Reply-To: remove ${name}`);
      if (header in headers) throw badConnection(`Give ${header} once`);
      if (!parseMailAddress(value)) throw badConnection(`${header} is an address, or a name and an address: Acme Billing <billing@example.com>`);
      headers[header] = value.trim();
    }
    if (!headers.From && !parseMailAddress((auth as SmtpLogin).username)) {
      throw badConnection('Say who the mail is from: headers { "From": "Acme Billing <billing@example.com>" } (the user name is not an address)');
    }
    return { baseUrl, headers };
  }

  /** The token cache key of a Zoho connection: it changes whenever the settings its token depends on do. */
  private zohoCacheKey(row: { id: string; companyId: string }, apiRoot: string, auth: ZohoOAuth) {
    return `${row.companyId}:${row.id}:${settingsKey(apiRoot, auth.organizationId, auth.clientId, auth.clientSecret, auth.refreshToken)}`;
  }

  /**
   * A Zoho Books connection: its organization's API root in one data centre, and its OAuth settings,
   * the secrets in the vault. The organization id goes in auth with them.
   */
  private validateZohoBooks(input: { baseUrl?: string; testPath?: string | null; headers?: Record<string, string>; auth?: unknown }) {
    if (!ZOHO_BOOKS_URL.test(String(input.baseUrl ?? ''))) {
      throw badConnection(
        "A Zoho Books connection's baseUrl is its data centre's API root, https://www.zohoapis.{com, eu, in, com.au, jp, ca, sa or ae}/books/v3",
      );
    }
    if (input.testPath != null) throw badConnection('A Zoho Books connection has no testPath: its test reads the organization');
    const headers = Object.keys(input.headers ?? {});
    if (headers.length) throw badConnection(`A Zoho Books connection takes no headers: remove ${headers.join(', ')}`);
    const auth = input.auth as ConnectionAuth | null | undefined;
    if (!auth) {
      throw badConnection(
        'Give the OAuth settings: auth { type: "zoho_oauth", organizationId, clientId, clientSecret: "{{secret:NAME}}", refreshToken: "{{secret:NAME}}" }',
      );
    }
    if (auth.type !== 'zoho_oauth') throw new BadRequestException({ code: 'BAD_AUTH', message: 'A Zoho Books connection\'s auth.type is "zoho_oauth"' });
  }

  /**
   * A WooCommerce connection: the store's address (WordPress may live under a path), and its
   * REST API key as two vault references. The adapter adds the API path itself.
   */
  private validateWooCommerce(input: { baseUrl?: string; testPath?: string | null; headers?: Record<string, string>; auth?: unknown }) {
    const shape = "A WooCommerce connection's baseUrl is the store's address, e.g. https://shop.example.com";
    const url = new URL(String(input.baseUrl));
    if (url.search || url.hash || url.username || url.password) throw badConnection(`${shape}, with no query, fragment or user`);
    if (/\/(wp-json|wp-admin)(\/|$)/i.test(url.pathname)) throw badConnection(`${shape}, without ${WOO_API_PATH} or /wp-admin: the adapter adds the API path`);
    if (input.testPath != null) throw badConnection("A WooCommerce connection has no testPath: its test reads the store's products, orders and currency");
    const headers = Object.keys(input.headers ?? {});
    if (headers.length) throw badConnection(`A WooCommerce connection takes no headers: remove ${headers.join(', ')}`);
    const auth = input.auth as ConnectionAuth | null | undefined;
    if (!auth) {
      throw badConnection('Give the REST API key: auth { type: "woocommerce_api_key", consumerKey: "{{secret:NAME}}", consumerSecret: "{{secret:NAME}}" }');
    }
    if (auth.type !== 'woocommerce_api_key') throw new BadRequestException({ code: 'BAD_AUTH', message: 'A WooCommerce connection\'s auth.type is "woocommerce_api_key"' });
  }

  /** A Razorpay connection: Razorpay's own API host, no headers or test path, and an API key from the vault. */
  private validateRazorpay(input: { baseUrl?: string; testPath?: string | null; headers?: Record<string, string>; auth?: unknown }) {
    if (String(input.baseUrl ?? '').replace(/\/+$/, '') !== RAZORPAY_API_URL) throw badConnection(`A Razorpay connection's baseUrl is ${RAZORPAY_API_URL}`);
    if (input.testPath != null) throw badConnection('A Razorpay connection has no testPath: its test reads one payment with the key');
    const headers = Object.keys(input.headers ?? {});
    if (headers.length) throw badConnection(`A Razorpay connection takes no headers: remove ${headers.join(', ')}`);
    const auth = input.auth as ConnectionAuth | null | undefined;
    if (!auth) throw badConnection('Give the API key: auth { type: "razorpay_api_key", keyId: "rzp_live_…", keySecret: "{{secret:NAME}}" }');
    if (auth.type !== 'razorpay_api_key') throw new BadRequestException({ code: 'BAD_AUTH', message: 'A Razorpay connection\'s auth.type is "razorpay_api_key"' });
  }

  /** A Google Sheets connection: Google's Sheets API host, no headers or test path, and a service account whose key is in the vault. */
  private validateGoogleSheets(input: { baseUrl?: string; testPath?: string | null; headers?: Record<string, string>; auth?: unknown }) {
    if (String(input.baseUrl ?? '').replace(/\/+$/, '') !== GOOGLE_SHEETS_API_URL) throw badConnection(`A Google Sheets connection's baseUrl is ${GOOGLE_SHEETS_API_URL}`);
    if (input.testPath != null) throw badConnection('A Google Sheets connection has no testPath: its test signs in as the service account');
    const headers = Object.keys(input.headers ?? {});
    if (headers.length) throw badConnection(`A Google Sheets connection takes no headers: remove ${headers.join(', ')}`);
    const auth = input.auth as ConnectionAuth | null | undefined;
    if (!auth) {
      throw badConnection('Give the service account: auth { type: "google_service_account", clientEmail: "name@project.iam.gserviceaccount.com", privateKey: "{{secret:NAME}}" }');
    }
    if (auth.type !== 'google_service_account') throw new BadRequestException({ code: 'BAD_AUTH', message: 'A Google Sheets connection\'s auth.type is "google_service_account"' });
  }

  /** A Shopify connection: the store's admin domain, and one way to get its token, from the vault only. */
  private validateShopify(input: { baseUrl?: string; testPath?: string | null; headers?: Record<string, string>; auth?: unknown }) {
    if (!SHOPIFY_STORE_URL.test(String(input.baseUrl ?? ''))) {
      throw badConnection("A Shopify connection's baseUrl is the store's admin domain, https://{store}.myshopify.com");
    }
    if (input.testPath != null) throw badConnection('A Shopify connection has no testPath: its test asks the store for its name and scopes');
    const header = tokenHeaderOf(input.headers);
    const others = Object.keys(input.headers ?? {}).filter((h) => h !== header);
    if (others.length) throw badConnection(`A Shopify connection takes no header but ${SHOPIFY_TOKEN_HEADER}: remove ${others.join(', ')}`);
    const auth = input.auth as ConnectionAuth | null | undefined;
    if (auth && auth.type !== 'shopify_client_credentials') {
      throw new BadRequestException({ code: 'BAD_AUTH', message: "A Shopify connection's auth.type is \"shopify_client_credentials\"" });
    }
    if (auth && header) throw badConnection(`Give the access token one way: the ${SHOPIFY_TOKEN_HEADER} header, or auth`);
    if (!auth && !header) {
      throw badConnection(
        `Give the access token: headers { "${SHOPIFY_TOKEN_HEADER}": "{{secret:NAME}}" } for a custom app, or auth { type: "shopify_client_credentials", clientId, clientSecret: "{{secret:NAME}}" } for a Dev Dashboard app`,
      );
    }
    if (header && !SECRET_REF_ONLY.test(input.headers![header].trim())) {
      throw new BadRequestException({ code: 'PLAINTEXT_CREDENTIAL', message: `Store the access token in the secret vault and give ${SHOPIFY_TOKEN_HEADER} as {{secret:NAME}}` });
    }
  }

  /** Checks a connection's settings as they will be stored, and returns its address and headers as they are stored. */
  private validate(input: ConnectionInput, partial: boolean): { baseUrl: string; headers: Record<string, string> } {
    // A mail server's address is not an HTTPS URL: its own check reads it.
    if (input.kind !== 'SMTP' && (!partial || input.baseUrl !== undefined)) {
      let url: URL;
      try {
        url = new URL(String(input.baseUrl));
      } catch {
        throw new BadRequestException('baseUrl must be a valid URL');
      }
      if (url.protocol !== 'https:') throw new BadRequestException('baseUrl must use https');
    }
    if (input.testPath != null && (typeof input.testPath !== 'string' || !input.testPath.startsWith('/') || input.testPath.length > 500)) {
      throw new BadRequestException('testPath must be a path starting with "/"');
    }
    if (input.headers !== undefined) {
      if (typeof input.headers !== 'object' || Array.isArray(input.headers) || Object.values(input.headers).some((v) => typeof v !== 'string')) {
        throw new BadRequestException('headers must map names to strings');
      }
    }
    if (input.auth && hasAuthorizationHeader(input.headers)) {
      throw new BadRequestException({ code: 'BAD_AUTH', message: 'A connection with auth sends its own Authorization header; remove the header' });
    }
    const authType = (input.auth as ConnectionAuth | null | undefined)?.type;
    if (input.kind === 'SMTP') return this.validateSmtp(input);
    if (input.kind === 'SHOPIFY') this.validateShopify(input);
    else if (input.kind === 'WOOCOMMERCE') this.validateWooCommerce(input);
    else if (input.kind === 'ZOHO_BOOKS') this.validateZohoBooks(input);
    else if (input.kind === 'RAZORPAY') this.validateRazorpay(input);
    else if (input.kind === 'GOOGLE_SHEETS') this.validateGoogleSheets(input);
    else if (authType === 'shopify_client_credentials') {
      throw new BadRequestException({ code: 'BAD_AUTH', message: 'shopify_client_credentials is for a Shopify connection (kind "SHOPIFY")' });
    } else if (authType === 'woocommerce_api_key') {
      throw new BadRequestException({ code: 'BAD_AUTH', message: 'woocommerce_api_key is for a WooCommerce connection (kind "WOOCOMMERCE")' });
    } else if (authType === 'zoho_oauth') {
      throw new BadRequestException({ code: 'BAD_AUTH', message: 'zoho_oauth is for a Zoho Books connection (kind "ZOHO_BOOKS")' });
    } else if (authType === 'razorpay_api_key') {
      throw new BadRequestException({ code: 'BAD_AUTH', message: 'razorpay_api_key is for a Razorpay connection (kind "RAZORPAY")' });
    } else if (authType === 'smtp_login') {
      throw new BadRequestException({ code: 'BAD_AUTH', message: 'smtp_login is for a mail server connection (kind "SMTP")' });
    } else if (authType === 'google_service_account') {
      throw new BadRequestException({ code: 'BAD_AUTH', message: 'google_service_account is for a Google Sheets connection (kind "GOOGLE_SHEETS")' });
    }
    const found = plaintextCredentialFindings({ url: input.baseUrl, headers: input.headers });
    if (found.length) {
      throw new BadRequestException({
        code: 'PLAINTEXT_CREDENTIAL',
        message: `Store credentials in the secret vault and refer to them as {{secret:NAME}}: ${found.join(', ')}`,
      });
    }
    return { baseUrl: input.baseUrl!, headers: input.headers ?? {} };
  }

  private view<T extends { headers: Prisma.JsonValue }>(row: T) {
    return { ...row, headers: (row.headers ?? {}) as Record<string, string> };
  }

  /** The connections, each with its last test result and the last time a workflow used it. */
  async list() {
    const companyId = requireTenantCompanyId();
    const rows = await this.prisma.integrationConnection.findMany({ where: { companyId }, orderBy: { name: 'asc' } });
    const lastRuns = await this.executions.lastRuns(rows.map((r) => r.name));
    return rows.map((r) => ({ ...this.view(r), lastRun: lastRuns.get(r.name) ?? null }));
  }

  /**
   * A connection's target for an outbound call by this company. Headers still hold
   * {{secret:...}} references; `oauth` gives a Bearer token when the connection uses OAuth.
   */
  async lookup(name: string): Promise<ConnectionTarget | null> {
    const companyId = requireTenantCompanyId();
    const row = await this.prisma.integrationConnection.findUnique({
      where: { companyId_name: { companyId, name } },
      select: { id: true, companyId: true, kind: true, baseUrl: true, headers: true, auth: true },
    });
    if (!row) return null;
    const headers = (row.headers ?? {}) as Record<string, string>;
    if (row.kind === 'SHOPIFY') return { id: row.id, kind: row.kind, baseUrl: row.baseUrl, headers, shopify: this.shopifyAccessFor(row) };
    if (row.kind === 'WOOCOMMERCE') return { id: row.id, kind: row.kind, baseUrl: row.baseUrl, headers, woocommerce: this.wooAccessFor(row) };
    if (row.kind === 'ZOHO_BOOKS') return { id: row.id, kind: row.kind, baseUrl: row.baseUrl, headers, zohoBooks: this.zohoAccessFor(row) };
    if (row.kind === 'SMTP') return { id: row.id, kind: row.kind, baseUrl: row.baseUrl, headers, smtp: this.smtpAccessFor(row) };
    if (row.kind === 'RAZORPAY') return { id: row.id, kind: row.kind, baseUrl: row.baseUrl, headers, razorpay: this.razorpayAccessFor(row) };
    if (row.kind === 'GOOGLE_SHEETS') return { id: row.id, kind: row.kind, baseUrl: row.baseUrl, headers, googleSheets: this.googleSheetsAccessFor(row) };
    const oauth = this.bearerFor(row);
    return { id: row.id, kind: row.kind, baseUrl: row.baseUrl, headers, ...(oauth ? { oauth } : {}) };
  }

  private async find(name: string) {
    const companyId = requireTenantCompanyId();
    const row = await this.prisma.integrationConnection.findUnique({ where: { companyId_name: { companyId, name } } });
    if (!row) throw new NotFoundException(`No connection named ${name}`);
    return row;
  }

  async create(user: RequestUser, name: string, input: ConnectionInput) {
    const companyId = requireTenantCompanyId();
    if (!SECRET_NAME.test(name)) throw new BadRequestException('Connection names start with a letter and use letters, digits, ".", "_" or "-" (at most 64)');
    const kind = input.kind ?? 'REST';
    if (!(CONNECTION_KINDS as readonly string[]).includes(kind)) throw badConnection(`kind must be one of ${CONNECTION_KINDS.join(', ')}`);
    const auth = this.parseAuth(input.auth);
    const stored = this.validate({ ...input, kind, auth }, false);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await assertIntegrationLimit(tx, 'connections', companyId, connectionLimit(), () => tx.integrationConnection.count({ where: { companyId } }));
        // The plan's quota (#240): Each plan has its own number, and an Enterprise record can change it. Counted under the same lock.
        const plan = (await tx.company.findUnique({ where: { id: companyId }, select: { subscriptionPlan: true } }))?.subscriptionPlan;
        const quota = plan ? limitsFor(plan, await loadLimitOverride(tx, companyId)).maxIntegrations : null;
        if (quota !== null && (await tx.integrationConnection.count({ where: { companyId } })) >= quota) {
          throw new ForbiddenException({ code: 'PLAN_LIMIT_REACHED', message: `Your plan allows up to ${quota} integration(s). Upgrade to add more.`, details: { limit: quota, plan } });
        }
        return tx.integrationConnection.create({
          data: {
            companyId,
            name,
            kind,
            baseUrl: stored.baseUrl,
            testPath: input.testPath ?? null,
            headers: stored.headers,
            ...(auth ? { auth: auth as unknown as Prisma.InputJsonValue } : {}),
            createdById: user.id,
            updatedById: user.id,
          },
        });
      });
      await this.audit.logTenant(user, {
        action: AuditAction.CONNECTION_CREATED,
        entityType: 'IntegrationConnection',
        entityId: row.id,
        newValues: { name, kind: row.kind, baseUrl: row.baseUrl, auth: authSummary(row.auth) },
      });
      return this.view(row);
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new ConflictException(`A connection named ${name} already exists`);
      throw err;
    }
  }

  async update(user: RequestUser, name: string, input: ConnectionInput) {
    const before = await this.find(name);
    if (input.kind !== undefined && input.kind !== before.kind) throw badConnection("A connection's kind cannot change: create another connection");
    // Checked as it will be stored: changed fields, else the current ones.
    const headers = input.headers ?? ((before.headers ?? {}) as Record<string, string>);
    const auth = input.auth !== undefined ? this.parseAuth(input.auth) : before.auth;
    const testPath = input.testPath !== undefined ? input.testPath : before.testPath;
    const stored = this.validate({ kind: before.kind, baseUrl: input.baseUrl ?? before.baseUrl, testPath, headers, auth }, false);
    // Another address, headers or key reach another account: for a sync that writes into the books, that decides what it does.
    if (input.baseUrl !== undefined || input.headers !== undefined || input.auth !== undefined) {
      assertMayRedirectSyncs(user, before.kind, await this.prisma.integrationSync.findMany({ where: { connectionId: before.id }, select: { name: true, entity: true } }));
    }
    const row = await this.prisma.integrationConnection.update({
      where: { id: before.id },
      data: {
        ...(input.baseUrl !== undefined ? { baseUrl: stored.baseUrl } : {}),
        ...(input.testPath !== undefined ? { testPath: input.testPath } : {}),
        ...(input.headers !== undefined ? { headers: stored.headers } : {}),
        // null removes it.
        ...(input.auth !== undefined ? { auth: auth ? (auth as unknown as Prisma.InputJsonValue) : Prisma.DbNull } : {}),
        updatedById: user.id,
      },
    });
    await this.audit.logTenant(user, {
      action: AuditAction.CONNECTION_UPDATED,
      entityType: 'IntegrationConnection',
      entityId: row.id,
      oldValues: { baseUrl: before.baseUrl, testPath: before.testPath, headerNames: Object.keys((before.headers ?? {}) as object), auth: authSummary(before.auth) },
      newValues: { baseUrl: row.baseUrl, testPath: row.testPath, headerNames: Object.keys((row.headers ?? {}) as object), auth: authSummary(row.auth) },
    });
    return this.view(row);
  }

  async remove(user: RequestUser, name: string) {
    const row = await this.find(name);
    const syncs = await this.prisma.integrationSync.findMany({ where: { connectionId: row.id }, select: { name: true } });
    if (syncs.length) {
      throw new ConflictException({ code: 'CONNECTION_IN_USE', message: `Syncs use this connection: ${syncs.map((s) => s.name).join(', ')}. Delete or move them first.` });
    }
    await this.prisma.integrationConnection.delete({ where: { id: row.id } });
    await this.audit.logTenant(user, { action: AuditAction.CONNECTION_DELETED, entityType: 'IntegrationConnection', entityId: row.id, newValues: { name } });
  }

  /**
   * Reach the connection once and record what happened: a GET of the base URL and test path,
   * for a Shopify connection a GraphQL query for the store's name and the token's scopes, for a
   * WooCommerce one reads of its products, orders and currency, for a Zoho Books one a read of
   * its organization, for a mail server a sign-in that sends nothing, for a Razorpay one a
   * read of one payment, and for a Google Sheets one a sign-in as its service account.
   */
  async test(user: RequestUser, name: string): Promise<TestResult> {
    const row = await this.find(name);
    if (!(await this.withinTestLimit(row.companyId))) {
      throw new HttpException(`At most ${connectionTestLimit()} connection tests per minute`, HttpStatus.TOO_MANY_REQUESTS);
    }
    const used: string[] = [];
    const started = performance.now();
    if (row.kind === 'SHOPIFY') return this.recordTest(user, row, name, await this.testShopify(row, used, name), used, started);
    if (row.kind === 'WOOCOMMERCE') return this.recordTest(user, row, name, await this.testWooCommerce(row, used, name), used, started);
    if (row.kind === 'ZOHO_BOOKS') return this.recordTest(user, row, name, await this.testZohoBooks(row, used, name), used, started);
    if (row.kind === 'SMTP') return this.recordTest(user, row, name, await this.testSmtp(row, used, name), used, started);
    if (row.kind === 'RAZORPAY') return this.recordTest(user, row, name, await this.testRazorpay(row, used, name), used, started);
    if (row.kind === 'GOOGLE_SHEETS') return this.recordTest(user, row, name, await this.testGoogleSheets(row, used, name), used, started);
    // Base path is kept: https://api.example.com/v2 + /ping is https://api.example.com/v2/ping.
    const url = row.testPath ? `${row.baseUrl.replace(/\/+$/, '')}${row.testPath}` : row.baseUrl;
    const policy = egressPolicyFromEnv();
    let result: Omit<TestResult, 'latencyMs' | 'testedAt'>;
    try {
      // Same order as a webhook: the destination must be allowed before any secret is decrypted.
      assertAllowedUrl(url, policy);
      const headers: Record<string, string> = {};
      for (const [header, value] of Object.entries((row.headers ?? {}) as Record<string, string>)) {
        headers[header] = await resolveSecretRefs(value, async (secret) => {
          const v = await this.vault.reveal(secret, `connection test ${name}`);
          used.push(v);
          return v;
        });
      }
      const oauth = this.bearerFor(row, used);
      const request = async () =>
        safeRequest('GET', url, undefined, oauth ? { ...headers, Authorization: `Bearer ${await oauth.bearer(`connection test ${name}`)}` } : headers, policy, this.deps);
      let { status } = await request();
      // A token the endpoint no longer accepts: a fresh one, once.
      if (oauth && status === 401) {
        oauth.drop();
        ({ status } = await request());
      }
      result = { ok: status >= 200 && status < 300, status, detail: `HTTP ${status}` };
    } catch (err) {
      const blocked = err instanceof EgressBlockedError;
      const message = err instanceof HttpException ? String((err.getResponse() as { message?: string }).message ?? err.message) : (err as Error).message;
      result = { ok: false, status: null, detail: `${blocked ? 'blocked: ' : err instanceof OAuthTokenError ? 'oauth: ' : ''}${message}` };
    }
    return this.recordTest(user, row, name, result, used, started);
  }

  /** The store's name and domain, and the scopes the token carries, through the egress guard. */
  private async testShopify(
    row: { id: string; companyId: string; baseUrl: string; headers: Prisma.JsonValue; auth: Prisma.JsonValue | null },
    used: string[],
    name: string,
  ): Promise<Omit<TestResult, 'latencyMs' | 'testedAt'>> {
    type Answer = { shop: { name: string; myshopifyDomain: string }; currentAppInstallation: { accessScopes: { handle: string }[] } | null };
    try {
      const data = await shopifyGraphql<Answer>(this.shopifyAccessFor(row, used), SHOPIFY_TEST_QUERY, {}, { policy: egressPolicyFromEnv(), deps: this.deps, purpose: `connection test ${name}` });
      const scopes = (data.currentAppInstallation?.accessScopes ?? []).map((s) => s.handle).sort();
      return { ok: true, status: 200, detail: `Shopify ${data.shop.name} (${data.shop.myshopifyDomain}), API ${SHOPIFY_API_VERSION}; scopes: ${scopes.join(', ') || 'none'}` };
    } catch (err) {
      if (err instanceof EgressBlockedError) return { ok: false, status: null, detail: `blocked: ${err.message}` };
      if (err instanceof ShopifyError) return { ok: false, status: err.code && /^\d{3}$/.test(err.code) ? Number(err.code) : null, detail: `shopify: ${err.message}` };
      throw err;
    }
  }

  /** Whether the key works, and in which mode: one payment read, through the egress guard. */
  private async testRazorpay(row: { auth: Prisma.JsonValue | null }, used: string[], name: string): Promise<Omit<TestResult, 'latencyMs' | 'testedAt'>> {
    try {
      const { mode } = await razorpayKeyCheck(this.razorpayAccessFor(row, used), { policy: egressPolicyFromEnv(), deps: this.deps, purpose: `connection test ${name}` });
      return { ok: true, status: 200, detail: `Razorpay: the key works${mode ? ` (${mode} mode)` : ''}` };
    } catch (err) {
      if (err instanceof EgressBlockedError) return { ok: false, status: null, detail: `blocked: ${err.message}` };
      if (err instanceof RazorpayError) return { ok: false, status: err.status ?? null, detail: `razorpay: ${err.message}` };
      throw err;
    }
  }

  /**
   * Whether Google gives the service account a token for the Sheets scope. Which spreadsheets it may
   * open depends on what is shared with it, so each sync's first run reports that.
   */
  private async testGoogleSheets(row: { id: string; companyId: string; auth: Prisma.JsonValue | null }, used: string[], name: string): Promise<Omit<TestResult, 'latencyMs' | 'testedAt'>> {
    const access = this.googleSheetsAccessFor(row, used);
    access.dropToken();
    try {
      await access.token(`connection test ${name}`);
      return { ok: true, status: 200, detail: `Google Sheets: signed in as ${access.clientEmail}; share each spreadsheet with it as an editor` };
    } catch (err) {
      if (err instanceof EgressBlockedError) return { ok: false, status: null, detail: `blocked: ${err.message}` };
      if (err instanceof OAuthTokenError) return { ok: false, status: null, detail: `google: ${err.message}` };
      throw err;
    }
  }

  /** How many products and orders the key can read, and the store's currency, through the egress guard. */
  private async testWooCommerce(row: { baseUrl: string; auth: Prisma.JsonValue | null }, used: string[], name: string): Promise<Omit<TestResult, 'latencyMs' | 'testedAt'>> {
    const access = this.wooAccessFor(row, used);
    try {
      const store = await wooStoreSummary(access, { policy: egressPolicyFromEnv(), deps: this.deps, purpose: `connection test ${name}` });
      const count = (n: number | null, noun: string) => (n === null ? `${noun}s readable` : `${n} ${noun}${n === 1 ? '' : 's'}`);
      return {
        ok: true,
        status: 200,
        detail: `WooCommerce ${new URL(access.storeUrl).host}: ${count(store.products, 'product')}, ${count(store.orders, 'order')}; currency ${store.currency ?? 'not readable by this key'}`,
      };
    } catch (err) {
      if (err instanceof EgressBlockedError) return { ok: false, status: null, detail: `blocked: ${err.message}` };
      if (err instanceof WooError) return { ok: false, status: err.status ?? null, detail: `woocommerce: ${err.message}` };
      throw err;
    }
  }

  /** The organization, among those the token's user may reach, through the egress guard. */
  private async testZohoBooks(
    row: { id: string; companyId: string; baseUrl: string; auth: Prisma.JsonValue | null },
    used: string[],
    name: string,
  ): Promise<Omit<TestResult, 'latencyMs' | 'testedAt'>> {
    const access = this.zohoAccessFor(row, used);
    try {
      const organizations = await zohoOrganizations(access, { policy: egressPolicyFromEnv(), deps: this.deps, purpose: `connection test ${name}` });
      const org = organizations.find((o) => o.organizationId === access.organizationId);
      if (!org) {
        return { ok: false, status: 200, detail: `zoho: organization ${access.organizationId} is not one this user can reach (${organizations.map((o) => o.organizationId).join(', ') || 'none'})` };
      }
      if (!org.active) return { ok: false, status: 200, detail: `zoho: organization ${org.name} (${org.organizationId}) is not active` };
      return { ok: true, status: 200, detail: `Zoho Books ${org.name} (organization ${org.organizationId}${org.planName ? `, ${org.planName} plan` : ''}); currency ${org.currencyCode ?? 'unknown'}` };
    } catch (err) {
      if (err instanceof EgressBlockedError) return { ok: false, status: null, detail: `blocked: ${err.message}` };
      if (err instanceof ZohoError) return { ok: false, status: err.status ?? null, detail: `zoho: ${err.message}` };
      throw err;
    }
  }

  /** Connects to the mail server, upgrades to TLS and signs in, through the egress guard; no mail is sent. */
  private async testSmtp(row: { baseUrl: string; headers: Prisma.JsonValue; auth: Prisma.JsonValue | null }, used: string[], name: string): Promise<Omit<TestResult, 'latencyMs' | 'testedAt'>> {
    const access = this.smtpAccessFor(row, used);
    const { host, port, secure } = access.server;
    try {
      await smtpVerify(access, { policy: egressPolicyFromEnv(), deps: this.smtpDeps, purpose: `connection test ${name}` });
      return { ok: true, status: 250, detail: `SMTP ${host}:${port} (${secure ? 'TLS' : 'STARTTLS'}): signed in; mail goes from ${access.from.address}` };
    } catch (err) {
      if (err instanceof EgressBlockedError) return { ok: false, status: null, detail: `blocked: ${err.message}` };
      if (err instanceof SmtpError) return { ok: false, status: err.responseCode ?? null, detail: `smtp: ${err.message}` };
      throw err;
    }
  }

  /**
   * Exchanges a Self Client's grant code for the organization's refresh token and keeps it in the
   * vault, in the secret auth.refreshToken names (a new version when it exists). The code works once
   * and for minutes; it is never stored. Rate limited with the tests, and audited.
   */
  async zohoGrant(user: RequestUser, name: string, code: string): Promise<{ secret: string; version: number }> {
    const row = await this.find(name);
    if (row.kind !== 'ZOHO_BOOKS') throw badConnection(`${name} is ${aKind(row.kind)} connection; only a Zoho Books connection takes a grant code`);
    if (typeof code !== 'string' || !/^[A-Za-z0-9._-]{10,500}$/.test(code.trim())) throw badConnection("A grant code is the Self Client's code, as Zoho's API console shows it");
    if (!(await this.withinTestLimit(row.companyId))) {
      throw new HttpException(`At most ${connectionTestLimit()} connection tests per minute`, HttpStatus.TOO_MANY_REQUESTS);
    }
    const auth = validateConnectionAuth(row.auth) as ZohoOAuth;
    const apiRoot = row.baseUrl.replace(/\/+$/, '');
    const accountsUrl = zohoAccountsUrl(apiRoot)!;
    const secret = /^\{\{secret:(.+)\}\}$/.exec(auth.refreshToken)![1];
    const used: string[] = [];
    let refreshToken: string;
    try {
      ({ refreshToken } = await zohoExchangeGrant(this.tokens, {
        cacheKey: this.zohoCacheKey(row, apiRoot, auth),
        auth,
        accountsUrl,
        code: code.trim(),
        reveal: (s) => this.vault.reveal(s, `zoho grant ${name}`),
        policy: egressPolicyFromEnv(),
        deps: this.deps,
        used,
      }));
    } catch (err) {
      if (err instanceof EgressBlockedError) throw badConnection(`blocked: ${err.message}`);
      if (err instanceof OAuthTokenError) throw new HttpException({ code: 'ZOHO_GRANT_FAILED', message: redact(`zoho: ${err.message}`, used) }, HttpStatus.BAD_GATEWAY);
      throw err;
    }
    const saved = await this.vault.put(user, secret, refreshToken);
    await this.audit.logTenant(user, { action: AuditAction.CONNECTION_UPDATED, entityType: 'IntegrationConnection', entityId: row.id, newValues: { name, change: 'zoho grant', secret, version: saved.version } });
    return { secret, version: saved.version };
  }

  private async recordTest(
    user: RequestUser,
    row: { id: string },
    name: string,
    result: Omit<TestResult, 'latencyMs' | 'testedAt'>,
    used: readonly string[],
    started: number,
  ): Promise<TestResult> {
    const tested: TestResult = { ...result, detail: redact(result.detail, used), latencyMs: Math.round(performance.now() - started), testedAt: new Date() };
    await this.prisma.integrationConnection.update({
      where: { id: row.id },
      data: { lastTestedAt: tested.testedAt, lastTestOk: tested.ok, lastTestDetail: tested.detail },
    });
    await this.audit.logTenant(user, {
      action: AuditAction.CONNECTION_TESTED,
      entityType: 'IntegrationConnection',
      entityId: row.id,
      newValues: { name, ok: tested.ok, status: tested.status, detail: tested.detail },
    });
    return tested;
  }

  /**
   * The store's active locations, so a stock sync can name one. Rate limited with the tests,
   * since each one calls the store with its token.
   */
  async shopifyLocations(name: string): Promise<{ id: string; name: string }[]> {
    const row = await this.find(name);
    if (row.kind !== 'SHOPIFY') throw badConnection(`${name} is ${aKind(row.kind)} connection; only a Shopify connection has locations`);
    if (!(await this.withinTestLimit(row.companyId))) {
      throw new HttpException(`At most ${connectionTestLimit()} connection tests per minute`, HttpStatus.TOO_MANY_REQUESTS);
    }
    const used: string[] = [];
    try {
      return await listLocations(this.shopifyAccessFor(row, used), { policy: egressPolicyFromEnv(), deps: this.deps, purpose: `locations of ${name}` });
    } catch (err) {
      if (err instanceof EgressBlockedError) throw badConnection(`blocked: ${err.message}`);
      if (err instanceof ShopifyError) throw new HttpException({ code: 'SHOPIFY_ERROR', message: redact(`shopify: ${err.message}`, used) }, HttpStatus.BAD_GATEWAY);
      throw err;
    }
  }

  /** The Zoho Books organization's taxes, so an invoice sync can map each GST rate to one. Rate limited with the tests. */
  async zohoTaxes(name: string): Promise<ZohoTax[]> {
    const row = await this.find(name);
    if (row.kind !== 'ZOHO_BOOKS') throw badConnection(`${name} is ${aKind(row.kind)} connection; only a Zoho Books connection has Zoho taxes`);
    if (!(await this.withinTestLimit(row.companyId))) {
      throw new HttpException(`At most ${connectionTestLimit()} connection tests per minute`, HttpStatus.TOO_MANY_REQUESTS);
    }
    const used: string[] = [];
    try {
      return await zohoTaxes(this.zohoAccessFor(row, used), { policy: egressPolicyFromEnv(), deps: this.deps, purpose: `taxes of ${name}` });
    } catch (err) {
      if (err instanceof EgressBlockedError) throw badConnection(`blocked: ${err.message}`);
      if (err instanceof ZohoError) throw new HttpException({ code: 'ZOHO_ERROR', message: redact(`zoho: ${err.message}`, used) }, HttpStatus.BAD_GATEWAY);
      throw err;
    }
  }

  private async withinTestLimit(companyId: string): Promise<boolean> {
    const key = `connection-test:rl:${companyId}:${Math.floor(Date.now() / 60_000)}`;
    try {
      const n = await this.redis.incr(key);
      if (n === 1) await this.redis.expire(key, 120);
      return n <= connectionTestLimit();
    } catch {
      return true;
    }
  }
}
