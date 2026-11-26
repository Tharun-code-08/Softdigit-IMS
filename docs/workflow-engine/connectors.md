# Workflow connectors (E12, #190)

A **connector** is a workflow action that reaches outside the system (`webhook`, `smtp.send`, an adapter's sync), or writes somewhere other than a customer message (`crm.update`, `pdf.generate`, `ai.summary`). This page covers how connectors run, the contract each one declares, and how to add and test a new one.

## How a connector runs

1. **Emit.** The graph executor reaches an `ACTION` node whose type isn't a customer message. It emits `workflow.action-requested` to the outbox, in the same transaction as the workflow step.
2. **Pick up.** The `connector-runner` consumer (`src/common/workflow-engine/connectors/connector-runner.consumer.ts`) handles the event as the event's company, under RLS. Its checks run in this order:
   - **Dedup.** It writes one `connector_executions` row per event. A row with a final status means the event was already handled.
   - **Entitlement.** The company needs the platform-only `connectors` flag, which is off by default. Otherwise the row is `NOT_ENTITLED`.
   - **Executable.** A deferred placeholder is `FAILED` and never runs.
   - **Rate limit.** At most `CONNECTOR_RATE_LIMIT_PER_MINUTE` per company (Redis, shared across nodes). Over the limit, the event is retried later.
3. **Outcome.** The action returns an `ActionResult`:

   | Result | Row | Retried? |
   |---|---|---|
   | `performed: true` | `SUCCEEDED` | no |
   | `retryable: true` (network, 5xx, 429) | `RETRYING` | yes: relay backoff, then `DEAD` |
   | detail contains `blocked` | `BLOCKED` | no |
   | anything else | `FAILED` | no |

   The row is the audit trail. It records tenant, workflow key and version, thread, node, action, the connection and destination, correlation id, attempts and the last detail.

## Versions (#195)

`GET /integrations/versions` (`api:manage`) says what the hub speaks, so an integrator knows what it builds against:

```json
{
  "api": { "version": "v1", "basePath": "/api/v1/integrations" },
  "webhook": { "version": 1, "header": "X-SoftdigitIMS-Webhook-Version" },
  "adapters": { "SHOPIFY": { "api": "Shopify Admin GraphQL API", "version": "2026-10" }, "WOOCOMMERCE": { "api": "WooCommerce REST API", "version": "v3" }, "ZOHO_BOOKS": { "api": "Zoho Books API", "version": "v3" }, "RAZORPAY": { "api": "Razorpay API", "version": "v1" }, "GOOGLE_SHEETS": { "api": "Google Sheets API", "version": "v4" } },
  "actions": [{ "type": "webhook", "version": 1, "executable": true }, "…"]
}
```

- **The hub API is v1**, under `/api/v1/integrations`. Within a version, changes only add: new fields, routes and values may appear, and none is removed, renamed or given another meaning. So a client should ignore fields it does not know.
- **A change that would break gets a new version**, offered beside the old one. The old one's responses then carry `Deprecation` and `Sunset` headers (RFC 9745, RFC 8594) for at least six months before it goes.
- **Webhooks.** Every delivery carries `X-SoftdigitIMS-Webhook-Version: 1`, the version of its contract: its headers, its retries, and the default body `{ version: 1, event: "workflow.action", context }`. A node's `body` template is sent as written, with the version in the header only. A receiver that sees a version it does not know should refuse the delivery rather than guess. A new version will be offered per connection, so a receiver moves when it is ready.
- **Adapters** each pin the version of their system's API in their client: Shopify's dated Admin API version (`SHOPIFY_API_VERSION`), WooCommerce's `wc/v3`, Zoho Books' `v3`, Razorpay's `v1`, Google Sheets' `v4`. Moving to a newer one is a release of its own, tested against that version.
- **Connector actions** keep their contract `version`, as for any action ("The contract", below).

## Execution history (#195)

A company reads its own rows, newest first. Both routes need `api:manage`, and RLS scopes them to the caller's company:

- `GET /integrations/executions` takes the filters `status`, `connection`, `actionType` and `workflowKey`, and pages with `take` (at most 100) and `cursor`. It returns `{ items, meta: { nextCursor, hasMore, limit } }`.
- `GET /integrations/executions/:id` returns one execution.

Each execution shows:
- **`connection`** is the saved connection a webhook named.
- **`target`** is the destination: a URL's origin and path, or a connection's path. It never includes a query string or user info.
- **`detail`** has any query string replaced with `[REDACTED]` before it is stored.
- **`retry`** appears only on a `RETRYING` execution and comes from its outbox event. It has the relay's `attempts`, `nextAttemptAt`, and `gaveUp: true` once the event was parked as `DEAD`.

`GET /integrations/connections` also gives each connection its `lastRun`: the latest execution that used it (`id`, `status`, `detail`, `at`).

**Retention.** The daily retention job removes a finished execution (`SUCCEEDED`, `FAILED`, `BLOCKED`, `NOT_ENTITLED`) 365 days after its last change (`CONNECTOR_EXECUTION_RETENTION_DAYS`), the same window as notification deliveries. A `RETRYING` execution is kept.

**Running one again.** `POST /integrations/executions/:id/retry` runs an execution again once its cause is fixed, for example after adding a connection or allowlist entry, enabling connectors, or once the receiving system is back.
- It works for `FAILED`, `BLOCKED` and `NOT_ENTITLED` executions, and for a `RETRYING` one whose `retry.gaveUp` is true.
- The execution's own event is delivered again. The runner repeats every check (entitlement, rate limit, egress) and keeps one history: `attempts` keeps counting.
- The row is claimed before the event is replayed. A second retry sent at the same time, a retry of an execution still being retried, or a retry of one that `SUCCEEDED` gets 409 `EXECUTION_NOT_RETRYABLE`. So does one whose outbox event is gone: acknowledged events are kept 90 days.
- Retries are audited as `CONNECTOR_RETRIED` and limited to 10 a minute.

## The contract

Every trigger, action and condition declares a `Contract` (`src/common/workflow-engine/plugins/contract.ts`):

```ts
readonly contract: Contract = {
  version: 1,       // bump when the parameters change meaning
  strict: true,     // refuse parameters not declared below
  description: 'POST the workflow context as JSON to an allowlisted HTTPS endpoint.',
  params: {
    url: { type: 'string', description: 'HTTPS URL on the egress allowlist (or use connection)' },
    headers: { type: 'object', description: 'Extra headers; credentials only as {{secret:NAME}}' },
  },
};
```

- **Save time.** Saving a workflow checks every node's parameters against its contract: `UNKNOWN_PARAM`, `MISSING_PARAM` and `BAD_PARAM` give 422, and every problem is listed. A typo fails at save time, not silently in production. The checks run in `WorkflowRegistryService.publish`, so they apply to every way a workflow is published: the platform admin's routes, a tenant's `POST /workflow-engine/workflows/:key/publish`, and the system defaults. An action or condition this release does not have gives `UNKNOWN_ACTION` or `UNKNOWN_CONDITION`, a connection the company does not have gives `UNKNOWN_CONNECTION`, and one of the wrong kind for the step (a webhook needs a REST connection, an email an SMTP one) gives `CONNECTION_KIND`. A system default cannot name a connection.
- **Catalogs.** `GET /platform/tenants/:id/workflows/actions` lists every action with its `kind`, `executable`, `version`, `description` and `params`. `GET …/workflows/conditions` does the same for conditions, and `GET …/workflows/triggers` for triggers, with `workflowKey` for a trigger tied to one key.
- **Open contracts.** A plugin whose options belong to another subsystem (`notify.*`, owned by the dispatch pipeline) uses `OPEN_CONTRACT`, which accepts any parameters.

## Triggers

A workflow names what starts it: `trigger: { type, version?, params? }`, checked against `TriggerRegistry` (`plugins/trigger-registry.ts`) on every publish path.
- **`UNKNOWN_TRIGGER`:** a type this release does not have.
- **`TRIGGER_VERSION`:** a `version` that is not the one this release has. Leave it out to accept the current one.
- **`UNKNOWN_PARAM` / `MISSING_PARAM` / `BAD_PARAM`:** parameters that break the trigger's contract.
- **`BAD_TRIGGER`:** a malformed trigger.
- **`TRIGGER_KEY`:** a trigger tied to a workflow key used on another key, or that key with another trigger.

| Trigger | Starts | Wired |
|---|---|---|
| `invoice.due` (v1) | the company's `invoice-dunning` workflow: the dunning sweep starts one thread per invoice | yes |
| `invoice.paid`, `stock.fell-below-minimum`, `inventory-lot.expiring`, `purchase-order.created`, `goods-receipt.created` (v1) | any key | not yet |

The deferred triggers are domain events the system already emits. A workflow may use one, and saving it warns that nothing starts it yet. It can still be simulated, and it starts running once a runner for that event ships. A workflow that names no trigger runs on the one its key implies, so an `invoice-dunning` graph saved before triggers existed still runs on `invoice.due`. A copy cloned under another key drops a trigger tied to the original key. The config compatibility check (#202) also reads the trigger of every stored workflow version in use:
- a trigger this release lacks is `incompatible`;
- another version, or parameters outside the contract, is `degraded`.

## Field mapping: webhook body templates (#195)

A webhook node may give `params.body`, a JSON object to send instead of the workflow context. It is filled in for each run.
- **Placeholders.** String values may name fields as `{{invoice.number}}`. `GET /platform/tenants/:id/workflows/fields` lists them:
  - invoice number, dates, currency, status, total, tax, discount, paid, credited and balance;
  - customer code, name, email, phone, tax id (GSTIN), PAN and address;
  - workflow key, version and node;
  - correlation id.
- **Types.** A string that is only a placeholder becomes the field's value with its type: `"{{invoice.balance}}"` sends a number. Other strings get their placeholders filled in as text. A field with no value is `null`, or empty inside text.
- **Where the values come from.** The invoice and customer are read for the run only when the template names them, within the run's company: its tenant context plus an explicit company filter. If they can't be read, nothing is sent and the action is retried.
- **Save-time checks.** These give 422:
  - `UNKNOWN_FIELD`: an unknown field;
  - `BAD_TEMPLATE`: a secret in the body (secrets go in headers), more than 6 levels, 200 values or 8 KB.

  The config compatibility check reports a stored template with a field this release lacks as `degraded`.

## Scheduled syncs (#195)

A sync pushes the company's changed records to a connection on a schedule. It uses `api:manage`.
- `PUT /integrations/syncs/:name` creates one with `{ connection, entity?, path?, body?, options?, intervalMinutes (5–1440), enabled?, startFrom? }`.
- What it sends depends on the connection's kind, and the first entity is the default:

  | Connection | `entity` | Records | Sent as |
  |---|---|---|---|
  | REST | `invoice` | changed invoices | webhooks, with `path` and `body` |
  | SHOPIFY | `product` | the company's changed products | `shopify.product.sync` |
  | SHOPIFY | `stock` | changed stock in `options.shopId` | `shopify.inventory.sync` at `options.locationId` |
  | SHOPIFY | `order` | the store's new orders (inbound) | `shopify.orders.import` into `options.shopId` |
  | SHOPIFY | `invoice` | changed invoices | `shopify.invoice.sync`, as Shopify orders |
  | WOOCOMMERCE | `product` | the company's changed products | `woocommerce.product.sync` |
  | WOOCOMMERCE | `stock` | changed stock in `options.shopId` | `woocommerce.inventory.sync` |
  | WOOCOMMERCE | `order` | the store's new orders (inbound) | `woocommerce.orders.import` into `options.shopId` |
  | WOOCOMMERCE | `invoice` | changed invoices | `woocommerce.invoice.sync`, as WooCommerce orders |
  | ZOHO_BOOKS | `invoice` | changed invoices, of `options.shopIds` when given | `zoho.invoice.sync`, as Zoho Books invoices, with `options.taxes` |
  | RAZORPAY | `invoice` | changed invoices | `razorpay.payment-link.sync`, as payment links, with `options.notifySms`, `notifyEmail`, `expireDays` |
  | RAZORPAY | `payment` | captured payments (inbound) | `razorpay.payments.import`, as payment receipts against their invoices |
  | RAZORPAY | `settlement` | the account's payments, refunds and settlements (inbound) | `razorpay.statement.import`, as lines of `options.bankAccountId` |
  | GOOGLE_SHEETS | `invoice` | changed invoices, one job per run | `google-sheets.invoices.sync`, a row each in `options.sheet` |
  | GOOGLE_SHEETS | `stock` | `options.shopId`'s stock, one job per run when it changed | `google-sheets.stock.sync`, the tab rewritten |
  | GOOGLE_SHEETS | `product` | the tab's rows (inbound) | `google-sheets.products.import`, as products stocked in `options.shopId` |

  A Shopify stock sync takes `options { shopId, locationId }`; a WooCommerce stock sync and an order sync take `options { shopId }`; a Zoho Books invoice sync takes `options { taxes, shopIds? }`, its tax map and its shops; a Razorpay invoice sync takes `options { notifySms?, notifyEmail?, expireDays? }` and a Razorpay settlement sync `options { bankAccountId }`; a Google Sheets sync takes `options { spreadsheet, sheet?, shopId? }` (see below); no other sync takes options (a Razorpay payment sync takes none). A WooCommerce store keeps one stock count per product, so it takes one stock sync (a second is 400 `BAD_SYNC`). A Shopify or WooCommerce sync takes no `path` or `body` (400 `BAD_SYNC`).

  A sync that writes into the books does so as the user who created it, so defining one (creating it, or changing its connection, entity, options, path or body) needs the permissions of what it writes, as the same records over the API would: a Razorpay payment sync `shop:write` or `billing:write`, a settlement sync `accounting:bank`, a Google Sheets product sync `product:write`; otherwise 403 `SYNC_FORBIDDEN`. So does changing what its connection reaches (the connection's address, headers or key, or the value of a vault secret it refers to): pointed at another account, the same sync writes that account's records. Switching a sync on or off, or changing its interval, needs only what the route asks.
- `PATCH /integrations/syncs/:name` changes one; `DELETE /integrations/syncs/:name` removes it.
- `POST /integrations/syncs/:name/reset { from: 'all' | 'now' | <ISO time> }` moves where the next run starts.
- `POST /integrations/syncs/:name/run` makes it due now.

How a run works:
- **One-minute dispatch.** A scheduled job finds due syncs and claims each `FOR UPDATE SKIP LOCKED`, so two API instances never queue the same changes. It then reads, for the sync's company only, up to 100 records changed after its cursor: `updated_at`, then `id`.
- **Settled changes only.** A record is sent once its change is a minute old (`SYNC_SETTLE_MS`). A row's change time is set when its transaction starts, so a cursor that moved on at once could pass a row whose transaction commits later.
- **Queuing.** It queues one `workflow.action-requested` event per record through the outbox, with:
  - the action and its `params`: `{ connection, path, body }` for a webhook, `{ connection }` for products, `{ connection, locationId }` for stock, `{ connection, taxes }` and the sync's id for Zoho Books invoices, `{ connection }` and the sync's id for Razorpay payment links;
  - the record: `invoiceId`, `productId`, or `productId` and `shopId`;
  - `workflowKey: sync:<name>`, `workflowVersion` the sync's version, and `threadId` the sync's id.

  It moves the cursor in the same transaction, so each change is queued once.
- **Batches and scheduling.** A full batch makes the sync due again on the next tick; otherwise the next run is `intervalMinutes` later.
- **Delivery.** It goes through the connector runner as for any connector: entitlement, rate limit, egress, credentials, retries, the execution history (`?workflowKey=sync:<name>`) and manual retry.
- **Without the `connectors` entitlement** nothing is queued and the cursor stays. Once connectors are enabled, the changes go.
- **Starting point.** A new sync starts from now (`startFrom: 'now'`); `startFrom: 'all'` sends every record first.
- **What raises its version.** Changing what it sends (connection, entity, path, body or options) raises its version. A connection a sync uses cannot be deleted (`CONNECTION_IN_USE`).
- **Delivery is at least once.** A receiver should treat the invoice number as its key.
- **Limit.** A company may have `MAX_SYNCS_PER_COMPANY` syncs, 20 by default.

## In the app: Settings → Integrations (#195)

Anyone with `api:manage` has an **Integrations** tab in Settings. It covers:
- the connections, with their last test and last run;
- adding a REST, Shopify, WooCommerce, Zoho Books, mail server (SMTP), Razorpay or Google Sheets connection, whose credentials are chosen from the vault, and giving a Zoho Books connection its grant code;
- the vault's secrets, by name only, which can be added, replaced or deleted;
- the syncs, which can be added (a Shopify stock sync picks its location from the store; a Zoho Books invoice sync maps each GST rate to one of the organization's taxes, filled in from them), switched on or off, run now, sent again from the start, or deleted;
- the history of runs, with retry for those that failed.

On a plan without integrations the tab shows what is set up and offers an upgrade instead of changes.

## Shopify connections (#195)

A connection of `kind: "SHOPIFY"` is one store's GraphQL Admin API. Its base URL is the store's admin domain, `https://{store}.myshopify.com`, and nothing else. Every query the adapter sends is written against one API version, `SHOPIFY_API_VERSION` (`2026-10`, accessible until 16 October 2027), which moves with the code.

The token comes from the vault in one of two ways, never both:

| The store's app | Connection settings |
|---|---|
| A Dev Dashboard app in the store's own organization (Shopify's current way) | `auth: { type: "shopify_client_credentials", clientId, clientSecret: "{{secret:NAME}}" }` |
| A custom app made in the store's admin (older) | `headers: { "X-Shopify-Access-Token": "{{secret:NAME}}" }` |

- **Client credentials.** The connector asks the store's `/admin/oauth/access_token` for a token, with the id and secret in the form body, as Shopify's reference does. It sends no scope: the token carries what the store granted the app.
  - The token lasts 24 hours and is cached in the process only.
  - When Shopify refuses it (401), the connector drops it and gets a fresh one, once.
  - The grant only works for a store in the app's own organization. Otherwise Shopify answers `shop_not_permitted`, and the test shows that code.
- **A custom app's token** is revealed from the vault for each use, like a webhook header.
- **Egress.** The store must be on `WEBHOOK_EGRESS_ALLOWED_HOSTS`, as `*.myshopify.com` or its own host. The check runs before the token is revealed or fetched.
- **Test.** `POST /integrations/connections/:name/test` asks the store for its name and domain, and for the scopes the token carries: `Shopify Acme (acme.myshopify.com), API 2026-10; scopes: read_products, write_inventory`.
- **Failures** follow Shopify's status codes:
  - retried: throttling (HTTP 429 or `THROTTLED`), Shopify's own errors (5xx or `INTERNAL_SERVER_ERROR`), a locked shop (423) and network trouble;
  - final: a refused token, a missing scope (`ACCESS_DENIED`), a frozen or forbidden shop (402, 403) and a wrong store (404).
- **Settings checks** (400):
  - `BAD_CONNECTION`: a URL that is not a store's admin domain, a test path, a header other than the token, the token given twice or not at all, or a change of `kind`;
  - `PLAINTEXT_CREDENTIAL`: a token or client secret that is not a vault reference;
  - `BAD_AUTH`: the wrong auth type for the kind.
- **Only the Shopify adapter uses it.** A webhook node naming a Shopify connection is refused when the workflow is saved (422 `CONNECTION_KIND`) and when it runs. A sync to it sends products or stock levels (below), not webhooks.

### Shopify syncs: products and stock levels out

Each SoftdigitIMS product is one Shopify variant, matched by SKU (the product code) and remembered as a link (`integration_links`). **SoftdigitIMS owns the variant's SKU and price, and its on-hand stock. The merchant owns the rest in Shopify:** title, description, images, options and publishing.

`shopify.product.sync`, for each changed product:
1. **Linked:** the variant's price and SKU are updated. A variant deleted in Shopify is linked again.
2. **Not linked:** a variant whose SKU is the product code is linked to. An SKU on several variants is refused: make it unique in Shopify.
3. **Neither:** the product is created as a **draft**, for the merchant to review and publish. It has one variant with the SKU, the price, tracked stock and no overselling. Its handle is `ims-{code}`, so a retry finds it instead of making another.
- A newly linked product gets its stock at once, wherever the connection's stock syncs set stock.
- An inactive product is left alone. Prices go as they are, in the store's currency.

`shopify.inventory.sync`, for each changed stock row of the sync's shop:
- **What is set.** The shop's stock becomes the variant's **on-hand** count at the location (`inventorySetQuantities`, name `on_hand`, reason `correction`).
  - On hand is the physical count. Shopify works out what is available from it, net of unfulfilled orders, so a push never hands back units an online order took.
  - SoftdigitIMS is the source of truth for the count, so there is no compare-and-swap (`changeFromQuantity: null`).
  - Each request has a fresh idempotency key: an absolute count set twice changes nothing.
  - Counts are whole units, rounded down, never below zero.
- **Activation.** The item is activated at the location the first time (`inventoryActivate`): since 2026-04, a quantity set where an item is not stocked waits on an inactive level. A refused activation is reported, and tried again on the next push.
- **A product not linked yet** is linked by SKU. With no such variant it fails until the product sync adds it, and the product sync then sets its stock.
- **Finding the location.** `GET /integrations/connections/:name/locations` lists the store's active locations, for `options.locationId`. It is rate limited like tests.

**Setting up a store:**
1. Give the app the scopes `read_products`, `write_products`, `read_inventory`, `write_inventory` and `read_locations`. The connection test lists the scopes the token carries.
2. Create a product sync with `startFrom: 'all'`.
3. Then create a stock sync with `startFrom: 'all'` and `options: { shopId, locationId }`.

### Shopify syncs: orders in

An order sync makes each new Shopify order a **sales order** in its shop (`options.shopId`), once. It reads the store rather than SoftdigitIMS's changes, so each run queues one `shopify.orders.import`, which reads up to 4 orders changed since the sync's cursor, oldest first, and moves the cursor as it goes. A full page makes the sync due again at once.

- **Exactly once.** Each order is linked to its sales order (`integration_links`, entity `shopify-order`). The sales order is created with the idempotency key `shopify-order:{id}`, so a retry or two runs at once never make another.
- **Lines** match products by SKU (the product code) among the shop's products, with the quantity after edits and the price after every discount.
  - Prices are before tax: in a store that shows prices with tax, the tax is taken out.
  - The tax rate is the sum of the line's Shopify tax rates, under the sales order rules (GST must be a valid slab).
  - Lines without a SKU, such as a custom item, are left out and named in the sales order's remarks.
- **Stops, never skips, on what needs a person.** An order with an SKU that isn't a product of the shop stops the run there, with the cursor before it. So does one refused by the sales order rules (the plan, the tax), or one with more than 50 lines. The execution history says why, and the next run imports it once fixed. To move past such an order instead, reset the sync to after it.
- **Skipped:** test and cancelled orders, orders with no line with a SKU, and orders SoftdigitIMS made itself (tagged `softdigit-ims`).
- **The customer** is the shop's customer with the order's email. Otherwise a new one is made, `SHOPIFY-{customer id}`. An order with neither email nor phone goes to `SHOPIFY-ONLINE`.
- **Who it acts as.** The sales order is made as the user who created the sync, with that user's permissions and the company's plan. If that user can no longer act for the company, the import stops: create the sync again.
- **Scopes:** `read_orders`. Shopify gives it the last 60 days of orders; older ones need `read_all_orders`. A new sync starts from now; `startFrom: 'all'` imports every order the token can read.

### Shopify syncs: invoices out

An invoice sync on a Shopify connection makes each issued invoice a **Shopify order**, once, and keeps the order level with the invoice after that.

- **Created** with `orderCreate`:
  - `sourceIdentifier` is the invoice number, with the tags `softdigit-ims` and `invoice`. So the order import never brings it back.
  - It is already `FULFILLED`: the goods left through SoftdigitIMS, so it stays out of Shopify's fulfillment queue.
  - No receipt goes to the customer, and stock is left alone (`inventoryBehaviour: BYPASS`): the stock sync owns stock.
  - Its financial status is `PAID`, `PARTIALLY_PAID` or `PENDING`, from what is paid.
- **Lines.** When the invoice covers its whole sales order, the lines are the order's:
  - a linked product goes as its variant;
  - the price is per unit, after the line discount and before tax;
  - each line carries its tax;
  - a fractional quantity goes as one line for its amount.

  Otherwise there is one line for the invoice's amount before tax, with its tax. The customer is upserted by email, when the invoice's customer has one.
- **Exactly once.** The order is linked to the invoice. Before creating one, the sync looks for the order it made for the invoice number, so a lost answer never makes a second order.
- **After that.**
  - An invoice paid in full marks the order paid (`orderMarkAsPaid`).
  - A voided invoice cancels it (`orderCancel`): no restock, no refund, no message to the customer.
- **Not sent:**
  - drafts;
  - invoices voided before they were sent;
  - invoices for a sales order that came from Shopify, whose order is already there.
- **Scopes:** `write_orders`, and `read_orders` for the check before creating.

## WooCommerce connections (#195)

A connection of `kind: "WOOCOMMERCE"` is one store's REST API, v3 (`/wp-json/wc/v3`). Its base URL is the store's address, `https://shop.example.com`, or with WordPress's own path, such as `https://example.com/store`. The adapter adds the API path, so a URL with `/wp-json` or `/wp-admin` is refused, as is one with a query (`?rest_route=`). The store needs WooCommerce 3.5+, WordPress 4.4+ and pretty permalinks: WooCommerce's REST API is not served under plain ones.

- **The key.** A REST API key made in WooCommerce → Settings → Advanced → REST API, with Read/Write access.
  - Together the consumer key and secret authenticate a request (the key as the user name, the secret as the password), so both live in the vault: `auth: { type: "woocommerce_api_key", consumerKey: "{{secret:NAME}}", consumerSecret: "{{secret:NAME}}" }`.
  - They go as HTTP Basic credentials, as WooCommerce's reference says for HTTPS. They are never sent in the query string, which the reference allows for servers that drop the `Authorization` header.
  - The key acts with its WordPress user's capabilities, so that user must be able to manage products and orders.
- **Methods.** The adapter sends only GET and POST. WooCommerce's routes take POST for an update as well as PUT, and some servers (ModSecurity) refuse PUT.
- **Egress.** The store's host must be on `WEBHOOK_EGRESS_ALLOWED_HOSTS`. The check runs before the key is revealed.
  - No redirect is followed, since the request carries the key: give the address as WordPress serves it (with or without `www`).
- **Test.** `POST /integrations/connections/:name/test` reads one product and one order, for the totals WordPress reports (`X-WP-Total`), then the store's currency: `WooCommerce shop.example.com: 120 products, 7 orders; currency INR`. A key whose user may not read the store's settings still passes, without a currency.
- **Failures** carry WordPress's own `code` and `message` (`woocommerce_rest_authentication_error: Consumer key is invalid.`):
  - retried: network trouble, throttling (429), a gateway timeout (408, 504) and the store's own failures (500, 502, 503);
  - final: a refused key (401), a missing permission or a firewall (403), a wrong address or plain permalinks (404, or an answer that is not JSON), a refused method (501) and a rejected value (400).
- **Settings checks** (400):
  - `BAD_CONNECTION`: an address with an API path, a query or a user; a test path or a header; no key; or a change of `kind`;
  - `PLAINTEXT_CREDENTIAL`: a consumer key or secret that is not a vault reference;
  - `BAD_AUTH`: the wrong auth type for the kind.
- **Only the WooCommerce adapter uses it.** A webhook node naming a WooCommerce connection is refused when the workflow is saved (422 `CONNECTION_KIND`) and when it runs. A sync to it sends products, stock levels or invoices, or imports the store's orders (below).

### WooCommerce syncs: products and stock levels out

Each SoftdigitIMS product is one WooCommerce product or variation, matched by SKU (the product code) and remembered as a link (`integration_links`, entity `product`, with a variation's parent). **SoftdigitIMS owns its SKU, regular price and stock. The merchant owns the rest in WooCommerce:** name, description, images, categories, attributes and publishing.

`woocommerce.product.sync`, for each changed product:
1. **Linked:** the regular price and SKU are updated (a variation under its parent). A product deleted or trashed in WooCommerce is linked again.
2. **Not linked:** a product or variation whose SKU is the product code is linked to.
   - WooCommerce searches variations too when asked for a SKU.
   - It compares SKUs without regard to case, and so does the match. A SKU on several products is refused: make it unique in WooCommerce.
3. **Neither:** the product is made as a **draft** simple product, for the merchant to review and publish, with the SKU, the price, managed stock and no backorders. WooCommerce refuses a second product with that SKU, so a retry finds this one instead of making another.
- A newly linked product gets its stock at once, where the connection's stock sync sends stock.
- An inactive product is left alone. Prices go as they are, in the store's currency.

`woocommerce.inventory.sync`, for each changed stock row of the sync's shop:
- **What is set.** The product's stock in WooCommerce (`manage_stock: true`, `stock_quantity`) becomes what the store may sell. That is the shop's stock less what open sales orders imported from this store (draft or confirmed) have not shipped.
  - WooCommerce takes an order's stock when the order is paid, while SoftdigitIMS takes it when the sales order ships. Without the difference, a push would hand back what web orders already took.
  - Counts are whole units, rounded down, never below zero.
  - The count is absolute and SoftdigitIMS is its source, so setting it twice changes nothing.
- **When an order is imported**, its products' stock is set again at once, since the new sales order now holds what WooCommerce took. A product the store doesn't have is left to the product sync.
- **A product not linked yet** is linked by SKU. With no such product it fails until the product sync adds it, and the product sync then sets its stock.
- **What stays the merchant's.** A web order cancelled in WooCommerce gives its stock back there. The sales order made for it still holds it until it is cancelled in SoftdigitIMS too. Refunds and stock edits in WooCommerce are overwritten by the next push.
- **Keep the shops the same.** The stock sync and the order sync should name the same shop: only orders imported into the stock sync's shop are held.

### WooCommerce syncs: orders in

An order sync makes each new WooCommerce sale a **sales order** in its shop (`options.shopId`), once. It needs WooCommerce 5.8 or later (`modified_after`). Each run queues one `woocommerce.orders.import`, which reads up to 50 orders changed since the sync's cursor, oldest first, and moves the cursor as it goes. A full page makes the sync due again at once.

- **Which orders.** Sales: orders on hold or processing, whose stock WooCommerce has taken, and completed ones. A pending order is not paid yet. It is read once it moves on, because that changes it.
- **Reading by change time.**
  - The query is `modified_after` with `dates_are_gmt`, the time in UTC with no offset. Every WooCommerce version reads that as given; older ones shift a time with an offset by the site's timezone.
  - The filter is exclusive and to the second, so a page starts a second before the cursor. Orders sharing the cursor's second are read again and skipped, since they are linked.
  - A whole page changed in one second, as by a bulk edit, would never move the cursor, so the run reads on to the next page. It stops after 1,000 such orders and says so: reset the sync past that time.
  - A store that ignores `modified_after` (before 5.8) answers older orders. The import refuses that rather than bringing in the store's whole history.
- **Exactly once.** Each order is linked to its sales order (`integration_links`, entity `woocommerce-order`). The sales order is created with the idempotency key `woocommerce-order:{connection id}:{order id}`, since order ids are only unique within a store.
- **Lines** match products by SKU (the product code) among the shop's products, with the ordered quantity.
  - Prices are after discounts and before tax: WooCommerce keeps line totals without tax, whether the store shows prices with tax or not.
  - WooCommerce gives no tax rate per line, so the rate is the line's tax over its total, as a fraction, to the nearest whole percent when it is within 0.05 points. It is under the sales order rules (GST must be a valid slab).
  - Lines without a SKU are left out and named in the remarks. Shipping and fees are not imported, nor are refunds made in WooCommerce later.
- **Stops, never skips, on what needs a person.** An order with an SKU that isn't a product of the shop stops the run there, with the cursor before it, as does one refused by the sales order rules. The next run imports it once fixed, or reset the sync past it.
- **Skipped:** orders SoftdigitIMS made itself and orders with no line with a SKU. SoftdigitIMS's own orders (an invoice's) carry `payment_method: softdigit-ims`, and `created_via: softdigit-ims` from WooCommerce 9.9, which is the first version to take `created_via` on a new order. Before 9.9 every REST order says `rest-api`.
- **The customer** is the shop's customer with the order's billing email. Otherwise a new one is made: `WOO-{CONNECTION}-{account id}`, or `WOO-{CONNECTION}-O{order id}` for a guest. An order with neither email nor phone goes to `WOO-{CONNECTION}-ONLINE`.
- **Who it acts as.** The sales order is made as the user who created the sync, with that user's permissions and the company's plan. If that user can no longer act for the company, the import stops: create the sync again.
- **Stock.** Where the connection's stock sync sends this shop's stock, the imported order's products are set again at once (above).
- **The key** needs Read access to orders. A new sync starts from now; `startFrom: 'all'` imports every sale the key can read.

### WooCommerce syncs: invoices out

An invoice sync makes each issued SoftdigitIMS invoice a **WooCommerce order**, once. The order then follows the invoice: **completed** when it is paid in full, **cancelled** when it is voided. `woocommerce.invoice.sync`, for each changed invoice:

- **Not sent:** drafts, invoices voided before they were sent, and invoices for a sales order imported from this store (the order is already there).
- **Status.** On hold until the invoice is paid (WooCommerce's "awaiting payment"), completed when it is. A partly paid invoice stays on hold.
- **Lines.** When the invoice covers its whole sales order, each line goes at its price after discount and before tax:
  - a product of the store, linked or found by SKU, as a product line, a variation under its parent;
  - anything else as a fee: a product the store doesn't have, or a fractional quantity (WooCommerce counts whole units).

  Otherwise one fee for the invoice's amount.
- **The total is the invoice's.**
  - WooCommerce works an order's taxes out itself and takes none from the API, so the invoice's tax goes as a fee, "Tax".
  - Where the store calculates taxes (Settings → General → Enable taxes), the product lines go under its **Zero rate** class, so the tax isn't added twice. If that class has been deleted, WooCommerce refuses the order with `Invalid tax class`: add it back.
  - When WooCommerce's total still differs from the invoice's, the run says so.
- **No email to the customer.** The order has no billing email, and WooCommerce writes to a customer only at that address. The goods left through SoftdigitIMS, which gave its own invoice. The store's admin still gets WooCommerce's New order email, and its Cancelled order email when an order on hold is cancelled, if they are on (WooCommerce → Settings → Emails).
- **How it's marked.** `payment_method: softdigit-ims` ("SoftdigitIMS invoice") and the invoice number as `transaction_id`. The meta holds `softdigit_ims_invoice` (the invoice's id) and its number and date. `created_via: softdigit-ims` is set too, from WooCommerce 9.9. The order import never brings such an order back.
- **Exactly once.**
  - Before the order is made, the invoice is claimed: a link with no order yet (`integration_links`, entity `invoice`).
  - A run that finds a claim older than a minute takes it over. It first looks for the order the earlier run made: an order made since the claim, less 15 minutes for the store's clock, with the invoice's id and the payment method. It reads up to 500 such orders.
  - A newer claim is another run in flight: the run is retried.
  - The order's id replaces the claim once it is made.
- **Stock.** WooCommerce takes stock for an order on hold or completed, for products that manage it, and gives it back when the order is cancelled. So after making or cancelling the order, its products are set again to what the store may sell, where the connection's stock sync sends the invoice's shop.

## Zoho Books connections (#195)

A connection of `kind: "ZOHO_BOOKS"` is one Zoho Books organization's API, v3.
- **Base URL.** It is the organization's data-centre API root: `https://www.zohoapis.{com, eu, in, com.au, jp, ca, sa or ae}/books/v3`.
  - Each data centre has its own Zoho Accounts server for OAuth, which follows from the root, per Zoho's `/oauth/serverinfo`: `accounts.zoho.in` for `.in`, `accounts.zohocloud.ca` for `.ca`, and so on.
  - China (`.com.cn`) has no Accounts server in that list, so it isn't offered.
- **Settings.** `auth: { type: "zoho_oauth", organizationId, clientId, clientSecret: "{{secret:NAME}}", refreshToken: "{{secret:NAME}}" }`.
  - The organization ID is sent with every call, as Zoho Books requires (Zoho Books → Manage Organizations, or `GET /organizations`).
  - The client secret and the refresh token are always vault references. The client ID may be plain.

**Setting it up**
1. In Zoho's API console, make a **Self Client**. Store its client secret in the vault.
2. Add the connection. Its `refreshToken` names the vault secret the refresh token will be kept in, which need not exist yet.
3. In the Self Client, **Generate Code** with the scopes the syncs need. The test needs `ZohoBooks.settings.READ`; the invoice sync needs these, which the Grant dialog shows to copy:

   `ZohoBooks.settings.READ,ZohoBooks.settings.CREATE,ZohoBooks.contacts.READ,ZohoBooks.contacts.CREATE,ZohoBooks.invoices.READ,ZohoBooks.invoices.CREATE,ZohoBooks.customerpayments.CREATE`

   Taxes and items are under `settings`; marking an invoice sent and voiding it are `invoices.CREATE`.
4. Give the code to `POST /integrations/connections/:name/zoho-grant { code }`, or use Grant on the connection's row in Settings → Integrations.
   - The code works once and lasts only minutes.
   - It is exchanged at the Accounts server (`grant_type=authorization_code`). The refresh token Zoho answers with goes into the named vault secret, as a new version when it exists.
   - The code is never stored, and the exchange is audited.

**How it runs**
- **Tokens.** An access token comes from the refresh token (`grant_type=refresh_token`) and is cached in the process for its hour.
  - Zoho lets a refresh token make 10 access tokens in 10 minutes and keep 15 alive, so tokens are reused, never fetched per call.
  - When Zoho refuses one (401), the connector drops it and fetches a fresh one, once.
- **Credentials in the body, never the URL.** Zoho's pages show the token request's parameters in the query string. Zoho's own SDKs send the client id, secret, refresh token and code in the form body, and so does the connector.
- **Calls** carry `Authorization: Zoho-oauthtoken {token}`, as Zoho's reference requires, and `organization_id`. No redirect is followed.
- **Egress.** The API host (`www.zohoapis.in`) and the Accounts server (`accounts.zoho.in`) must both be on `WEBHOOK_EGRESS_ALLOWED_HOSTS`. The check runs before any secret is revealed.
- **Test.** `POST /integrations/connections/:name/test` finds the organization among those the token's user can reach: `Zoho Books Acme Traders (organization 60012345, PROFESSIONAL plan); currency INR`.
- **Failures** carry Zoho's `code` and `message` (`1002: Invoice does not exist.`).
  - Retried: the per-minute and concurrent limits (429, codes 44 and 1070), Zoho's own errors (5xx) and network trouble.
  - Final: the plan's daily limit (429, code 45, which resets the next day) and anything else.
  - The token endpoint answers a refusal with HTTP 200 and an `error` (`invalid_client`, `invalid_code`). Only its throttle, `Access Denied`, is retried.
- **Limits.** Zoho Books allows 100 calls a minute per organization, a daily number by plan (1,000 on Free), and 5 or 10 at once.
- **Settings checks** (400):
  - `BAD_CONNECTION`: a URL that isn't a data centre's API root, a test path, a header, or no OAuth settings;
  - `PLAINTEXT_CREDENTIAL`: a secret that isn't a vault reference;
  - `BAD_AUTH`: the wrong auth type for the kind, or an organization ID that isn't digits.
- **Only the Zoho Books adapter uses it.** A webhook naming it is refused (`CONNECTION_KIND`). It takes an invoice sync, below.

### Zoho Books syncs: invoices out

An invoice sync makes each issued SoftdigitIMS invoice a **Zoho Books invoice** under its own number, once. The invoice then follows it: **sent** at once, **paid** as it is paid, **voided** when it is. `zoho.invoice.sync`, for each changed invoice:

- **The tax map.** Zoho Books keeps GST as the organization's own taxes, so the sync names one for each rate it invoices, intra- and inter-state: `options: { taxes: { "intra:18": "<tax id>", "inter:18": "<tax id>", ... } }`.
  - `GET /integrations/connections/:name/zoho-taxes` lists the organization's taxes (rate limited with the connection tests). Within a state the tax is usually a group (CGST + SGST, `GST18`); to another state, an IGST tax (`IGST18`). Settings → Integrations fills the map in from them, for a person to check.
  - The supply is the sales order's own (intra- or inter-state) when the invoice is all of it, else as the shop's and the customer's GSTINs say.
  - **No guessed tax.** A line at a rate the map lacks stops the invoice before anything is made in Zoho: the run fails with `no Zoho Books tax is mapped for inter-state 18%: add it to the sync's tax map`. Add the rate and retry the run: it reads the sync's map as it is then (while the sync still sends to that connection). A 0% line the map has no tax for goes with no tax.
  - Keys are `intra:` or `inter:` and the rate, up to 40 of them; a tax id is Zoho's, digits only. A sync moved to another connection needs a new map (400 `BAD_SYNC` without one), since another organization's taxes have other ids.
- **The customer** is a Zoho contact: linked, else found by its name, `Name (CODE)` (contact names are unique in Zoho), else made.
  - A made contact is `business_gst` with its GSTIN and the state the GSTIN names (`place_of_contact`) when the customer has a valid one, else a `consumer`, with its billing address.
  - It has **no email or phone**, so Zoho writes nothing to the customer: the goods left through SoftdigitIMS, which gave its own invoice.
- **Lines.** Zoho needs an item on every line.
  - When the invoice covers its whole sales order, each line is its product's item at the line's price before tax, its discount and its unit. The item is linked, else found by name (`CODE Description`), else made with the SKU and HSN code.
  - Otherwise one line, "Invoice INV-…", of a `SoftdigitIMS invoice` service item, for the amount before tax at the rate its tax makes.
  - When Zoho's total differs from the invoice's, the run says so.
- **Place of supply.** The shop's state for an intra-state supply, the customer's for an inter-state one, as their GSTINs say; else the contact's place, as Zoho keeps it. A counter sale to a business from another state, intra-state as its sales order says, goes under the shop's state.
  - A GSTIN's first two digits become Zoho's two-letter code as Zoho Books India lists them ([valid state codes](https://www.zoho.com/in/books/kb/gst/valid-state-codes-list.html)). Zoho's codes differ from common ones in places: Andhra Pradesh is `AD`, Odisha `OD`, Telangana `TS`.
  - Before relying on it, send one invoice of each kind (intra- and inter-state) to the organization and check its GST in Zoho.
- **Which invoices.** A Zoho organization keeps one GST registration's books, so a sync sends one GSTIN's invoices.
  - `options.shopIds` names the shops whose invoices it sends (at most 50). Without it, every shop's invoices go.
  - Saving refuses (400 `BAD_SYNC`) shops of another company, and shops under more than one GSTIN. Without `shopIds`, it refuses a company whose shops are under more than one: `This company's shops are under more than one GSTIN (…): name the shops of one in options.shopIds`. A shop with no GSTIN adds none.
  - When a run would make a new Zoho invoice, it checks again. It does not send an invoice of a shop the sync no longer names. If the sync names no shops and the company's shops are now under more than one GSTIN (a shop added since), the run fails until shops are named. An invoice already in Zoho is still followed.
  - In Settings → Integrations, the sync's dialog lists the shops with their GSTINs, and waits for the shops of one.
- **Not sent:** drafts, and invoices voided before they were sent.
- **Sent to no one.** The invoice is made with `send=false` and then marked sent: an open invoice that takes payments, with no email.
- **Payments.** What is paid in SoftdigitIMS and Zoho does not have yet is recorded against the invoice (`payment_mode: others`, the invoice's reference). It is worked out from Zoho's own figure each run, never more than Zoho's balance, so a retry never records it twice.
- **Exactly once.**
  - The invoice number is unique in a Zoho organization and the invoice's id is its reference (`SoftdigitIMS:<id>`). An invoice under the number with that reference, made by an earlier run, is taken; one made otherwise is refused (`invoice number INV-… is taken in Zoho Books by another invoice`).
  - When Zoho refuses the number because another run made it a moment ago, that invoice is taken.
  - The link (`integration_links`, entity `invoice`) keeps Zoho's invoice id. Contacts and items are linked too (entities `customer`, `product`, `zoho-invoice-item`), so each is found or made once.
- **Calls.** A new invoice takes three Zoho Books calls (a search for its number, the invoice, marking it sent), two more for a new contact and two for each new item. A linked one takes one read, and one more to record a payment. Mind the plan's daily limit before sending every invoice again.

## SMTP connections (#195)

A connection of `kind: "SMTP"` is the company's own mail server: one mailbox that a workflow's email step (`smtp.send`) sends from.

- **Address.** `smtp://host:587` or `smtps://host:465`, on port 25, 465, 587 or 2525. Without a port, `smtp://` means 587 and `smtps://` means 465. It is stored with the host in lower case and the port said.
- **Always encrypted.** `smtps://` is TLS from the first byte. `smtp://` upgrades with STARTTLS, and stops if the server does not offer it: the password is never sent in the clear. The certificate is checked against the server's name, with TLS 1.2 or later.
- **Sign-in.** `auth: { type: "smtp_login", username, password: "{{secret:NAME}}" }`. The password is always a vault reference.
  - Most providers want an app password here, not the account's own: Gmail and Zoho with two-step verification, Microsoft 365 with SMTP AUTH enabled for the mailbox.
- **Who the mail is from.** `headers: { "From": "Acme Billing <billing@example.com>", "Reply-To": "accounts@example.com" }`. Both are optional and no other header is taken. Without `From`, mail is from the user name, which must then be an address. Most servers only send from the mailbox that signed in.
- **Egress.** The mail server's host must be on `WEBHOOK_EGRESS_ALLOWED_HOSTS`, every address it resolves to must be public, and the session goes to the address that was checked (an IPv4 one when the server has one). The checks run before the password is revealed.
- **Test.** `POST /integrations/connections/:name/test` connects, upgrades to TLS and signs in, then leaves. It sends nothing: `SMTP smtp.example.com:587 (STARTTLS): signed in; mail goes from billing@example.com`.
- **Failures** carry the server's own reply (`535 5.7.8 Username and Password not accepted`), with the password redacted in every form the session carries it.
  - Retried: a `4yz` reply (the server asks to try again later, RFC 5321) and network trouble.
  - Final: a `5yz` reply, a refused sign-in, and a TLS failure (no STARTTLS, or a certificate for another name).
- **Settings checks** (400):
  - `BAD_CONNECTION`: an address that is not `smtp://` or `smtps://` on a mail port, or has a user, path or query; a test path; a header other than `From` and `Reply-To`, or one that is not an address; no sign-in; no `From` when the user name is not an address; or a change of `kind`;
  - `PLAINTEXT_CREDENTIAL`: a password that is not a vault reference;
  - `BAD_AUTH`: the wrong auth type for the kind.
- **Only the mail step uses it.** A webhook naming an SMTP connection is refused (`CONNECTION_KIND`), and it takes no syncs (400 `BAD_SYNC`).

## Razorpay connections (#195)

A connection of `kind: "RAZORPAY"` is one Razorpay account's API, reached only by the Razorpay adapter. Its invoice sync gives each unpaid invoice a payment link the customer can pay by UPI, card or net banking.

- **Address.** Always `https://api.razorpay.com`; the adapter adds `/v1`. `api.razorpay.com` must be on `WEBHOOK_EGRESS_ALLOWED_HOSTS`.
- **Key.** `auth: { type: "razorpay_api_key", keyId: "rzp_live_…", keySecret: "{{secret:NAME}}" }`, made in the Razorpay Dashboard → Account & Settings → API Keys. The key id may be plain (Razorpay's own checkout shows it to browsers) or a vault reference; the secret is always a vault reference. The key goes as HTTP Basic credentials, after the egress check.
- **Test.** `POST /integrations/connections/:name/test` reads one payment: `Razorpay: the key works (test mode)`. The mode comes from the key id.
- **Failures** carry Razorpay's own description. Retried: throttling (429), Razorpay's own failures (5xx) and network trouble. Final: a refused key (401) and anything Razorpay rejects (400).
- **Settings checks** (400): `BAD_CONNECTION` for another address, a header, a test path, or no key; `PLAINTEXT_CREDENTIAL` for a secret that is not a vault reference; `BAD_AUTH` for the wrong auth type for the kind.
- **Only the adapter uses it.** A webhook naming a Razorpay connection is refused (`CONNECTION_KIND`).

### Razorpay syncs: invoices out, as payment links

An invoice sync on a Razorpay connection (`razorpay.payment-link.sync`) gives each issued invoice with a balance one Razorpay payment link for that balance, in rupees, and follows the invoice:

- **Exactly once.** The link's `reference_id` is the invoice's id, and Razorpay keeps a reference unique in the account, so a create sent again (a retry after a lost answer, two runs at once) is refused and the first link found by its reference.
- **The balance changes** (a part payment recorded here): the open link is cancelled and a new one made for the new balance, under the next reference (`{invoiceId}.2`, …). An expired link is replaced the same way. A link cancelled in Razorpay by a person is left as it is.
- **Never twice.** When Razorpay says a link was paid before it could be cancelled, it is not replaced: that would ask the customer to pay again. The payment comes in with the payment import.
- **Paid in full or voided here:** the open link is cancelled.
- **Who is told.** `options.notifySms` and `options.notifyEmail` (both off by default) have Razorpay text or email the link to the customer, with reminders, and only that contact detail is sent; the customer's name always goes, for the link's page. `options.expireDays` (1 to 180) closes a link after that many days; without it a link stays open until paid or cancelled.
- **Not sent:** drafts, invoices in a currency other than INR, and balances under ₹1. Partial payments of one link are off: a link asks for its whole amount.
- The link (`integration_links`, entity `razorpay:payment-link`) keeps the link's id, its reference, amount, status and short URL, which the sync's execution history also shows.

### Razorpay syncs: payments in

A payment sync on a Razorpay connection (`razorpay.payments.import`, inbound) records captured payments as payment receipts against their invoices, through the same payment rules as a receipt entered by hand (the plan, the open balance, the ledger voucher, the audit trail):

- **Which payments.** Payments through the invoice sync's own links are read off each link that is open or paid and not yet recorded, so they always match their invoice. Any other payment is recorded only when its notes name one of the company's invoices (`notes.invoice_id`, as a checkout integration can set it). The rest are listed by id in the run's detail, for a person to record; nothing is guessed.
- **Exactly once.** Each payment is recorded with the idempotency key `razorpay-payment:{id}` and linked to its receipt (`integration_links`, entity `razorpay:payment`), so a retry, an overlapping window or two runs at once never record it twice.
- **Never more than is owed.** A payment over the invoice's open balance (net of credit notes) records the balance and says how much was over; one for an invoice already settled, or voided, is not recorded and is reported for a refund or a hand entry. Invoices and payments in a currency other than INR are reported, not recorded.
- **The receipt** is dated the day the payment was made, in India; its method is `Razorpay` (booked to the mode of payment of that name when the company has one, else to the bank) and its reference the Razorpay payment id. It is made as the user who created the sync, who must be allowed to record payments (`shop:write` or `billing:write`) when the sync is defined and on every run.
- **The window.** Each run reads payments from a day before its cursor (a payment captured a while after it was made is still seen) up to a minute ago, then moves the cursor there. Its first run with `startFrom: "all"` reads 30 days back. Razorpay lists newest first and never says how many a window holds, so a run reads only a stretch it can read whole: when the window holds more than 1,000 payments, it reads from its start up to the latest earlier time that holds no more (found by halving, one request per try), moves the cursor there, and the next run reads on at once. Nothing in a busy window is skipped. When the look back and the new payments together hold more than 1,000, a run reads the new ones and as much of the look back as still fits, its most recent part, so every run gets further and late captures in the recent past are still seen.
- **Failures.** Razorpay or the database failing retries the run with its cursor where it was. A payment that cannot be recorded is reported and the run goes on: one changed by another payment at the same moment is tried once more, and one refused (the plan, a validation, no bank account in the books, its key used for another payment) needs a person. A link's payments are looked at again on each run until recorded; any other payment, on each run that reads it again.
- **Not imported:** refunds. A receipt is the payment's full amount: Razorpay takes its fees from the settlement to the bank, not from the payment (see the settlement sync).

### Razorpay syncs: the account's statement, into its clearing bank account

Razorpay holds customers' money between a payment and its settlement, so the books treat it as a bank account of its own: a clearing account. Make one in Accounting → Bank accounts (for example "Razorpay"), and point the `Razorpay` mode of payment at its ledger, so the payment sync's receipts land there. A settlement sync (`razorpay.statement.import`, inbound, `options { bankAccountId }`) then imports the Razorpay account's statement as that bank account's lines, for bank reconciliation:

| Line | Deposit or withdrawal | Reference | Matches |
|---|---|---|---|
| A captured payment (or one captured and since refunded) | deposit, the payment's amount | the payment id | the payment sync's receipt, whose reference is the same id |
| A refund, once made (pending or processed: Razorpay takes it from the balance when it is made) | withdrawal | the refund id | a refund entered by hand |
| A processed settlement | withdrawal, the amount paid to the bank | its UTR | the transfer to the real bank account, whose statement shows the same UTR |
| Its fee, without GST | withdrawal | the settlement id | a bank rule can book it to an expense |
| The GST on its fee | withdrawal | the settlement id | a bank rule can book it as input GST |

- **It nets to nothing.** A settlement pays out its payments less refunds, the fee and the GST on it (Razorpay's `fees` include the GST, so the fee line is `fees − tax`), so once settled the clearing account is back to what is still to be settled.
- **Exactly once.** Each line's key is the Razorpay id it comes from (`razorpay:payment:{id}`, `razorpay:settlement:{id}:fee`, …), so an overlapping window adds only what is new; a run that brings nothing new records no statement import.
- **Dates** are the day in India each entry was made.
- **The window.** Each run reads from three days before its cursor (a refund or settlement processed days later is still seen) up to a minute ago; its first run with `startFrom: "all"` reads 30 days back. Like the payment sync, a run reads only a stretch it can read whole (no more than 1,000 payments, refunds or settlements of a kind), and the next run reads on at once; each kind keeps as much of its look back as fits, so settlements and refunds, which are few, are read over all three days even when payments are busy. The lines are imported as the user who created the sync, who must be allowed to import bank statements (`accounting:bank`) when the sync is defined and on every run, with Accounting on. Its clearing account is checked when the sync is defined or changed, so it can always be switched off.
- **Settings checks** (400 `BAD_SYNC`): no `bankAccountId`, one that is not the company's, or an inactive one. A bank account made inactive later stops the run for a person (FAILED, not retried).
- Only what happened is imported: payments not captured and settlements not processed wait for a later run, and a failed refund is left out. A refund that fails after it was imported needs a line by hand.

## Google Sheets connections (#195)

A connection of `kind: "GOOGLE_SHEETS"` is a Google Cloud service account, reached only by the Google Sheets adapter. Its syncs keep tabs of the spreadsheets shared with it: a row per invoice, a shop's stock, or products typed into a sheet.

- **Set up in Google Cloud.** Enable the Google Sheets API in a project, make a service account there, and make a JSON key for it. Store the key file (or only its `private_key`) as a vault secret. Share each spreadsheet with the service account's email as an editor.
- **Address and auth.** `baseUrl: "https://sheets.googleapis.com"`, no headers or test path, and `auth: { type: "google_service_account", clientEmail: "name@project.iam.gserviceaccount.com", privateKey: "{{secret:NAME}}" }`. The email is plain (it is what spreadsheets are shared with); the key is always a vault reference. A key file for another account is refused.
- **Tokens.** The connector signs a short RS256 assertion with the key (RFC 7523) and exchanges it at `https://oauth2.googleapis.com/token` for an hour's token for the `spreadsheets` scope only, cached in the process like other OAuth tokens. The key never leaves the process. Both `sheets.googleapis.com` and `oauth2.googleapis.com` must be on `WEBHOOK_EGRESS_ALLOWED_HOSTS`.
- **Test.** `POST /integrations/connections/:name/test` signs in as the account: `Google Sheets: signed in as …; share each spreadsheet with it as an editor`. Which spreadsheets it may open shows on each sync's first run.
- **Failures.** Retried: throttling (429; Google allows 60 writes a minute per account), Google's own failures (5xx), network trouble, and a run that finds another run of its sync still writing. Final: a key Google refuses, a spreadsheet not shared with the account (403, which names the email to share it with), a missing spreadsheet or tab, and a tab holding someone else's data.
- **Only the adapter uses it.** A webhook naming a Google Sheets connection is refused (`CONNECTION_KIND`).

Every Google Sheets sync:
- takes `options { spreadsheet, sheet?, shopId? }`: the spreadsheet's address (`https://docs.google.com/spreadsheets/d/…`) or id, stored as `spreadsheetId`; the tab (default `Invoices`, `Stock` or `Products`); and, for stock and products, one of the company's shops. One tab is kept by one sync: a second sync on the same spreadsheet and tab (in any case) is 400 `BAD_SYNC`.
- queues **one job per run** that reads what changed itself and moves the sync's cursor, so a busy hour is a few calls to Google, not one per record.
- holds a **lease** while it reads what changed, writes and moves its cursor (an `integration_links` row, entity `google-sheets:lease`, taken over after 5 minutes), so a retry and the next run never write the same tab at once, nor an older state over a newer one.
- writes values **as they are** (`valueInputOption: RAW`): text that starts with `=` stays text and is never run as a formula.
- finds its tab by name in any case, as Google does, and writes to the tab's own title.
- never writes over a tab that holds someone else's data: a tab is its own only when its first cell is its header's, or when it is empty (a blank first cell over data is someone else's).
- sends large writes in batches of about 1 MB (Google takes up to 2 MB a request; Sheets calls may send that much, other connectors 64 KB), so a full batch of invoices or a large shop's stock goes in a few requests.

### Google Sheets syncs: invoices out

`google-sheets.invoices.sync` writes the company's invoices changed since the cursor (up to 200 a run; a full batch runs again at once), once their change is a minute old:
- **A row per issued invoice:** Invoice ID, Invoice number, Kind, Status, Invoice date, Due date, Customer, Customer GSTIN, Place of supply, Currency, Taxable value, CGST, SGST, IGST, Cess, Total, Paid, Credited, Balance due, Updated. Amounts are numbers; dates are `YYYY-MM-DD`. A voided invoice owes nothing. Drafts are not written.
- **Found by its id.** Column A holds the invoice's id, so the row is updated in place wherever it is after sorting or filtering; columns added after the last one are left alone. A row deleted by hand is added again at the invoice's next change.
- **Exactly once.** New rows go after the last row, under the sync's lease, so a row is added once.

### Google Sheets syncs: a shop's stock out

`google-sheets.stock.sync` rewrites the tab on its first run (and after a reset), then whenever the shop's stock, its products or their assignment to it changed since the last run: a row per active product the shop stocks, and per product it holds stock of, by SKU (SKU, Product, Category, UOM, HSN, On hand, Average cost, Stock value, Last movement). Rows are written over the old ones, a few hundred to a range, and any left below are cleared after, so the tab is never empty in between.

### Google Sheets syncs: products in

`google-sheets.products.import` (inbound) reads the whole tab each run and makes each row's product match it:
- **Columns.** Row 1 names them, in any order and case: `SKU` (or Product code), `Name`, `Category`, `UOM`, `Purchase price`, `Selling price`, and any of `HSN`, `GST rate`, `Brand`, `Active` (yes/no). Numbers may be written as a sheet shows them (`₹1,299.50`, `18%`). A tab without a SKU column, or naming a column twice, stops the run.
- **New SKUs** become products stocked in `options.shopId`, with no opening stock; they need Name, Category, UOM, Purchase price and Selling price. **Existing SKUs** take only the cells that are filled in and differ; an empty cell leaves the value as it is. **Stock is never changed.**
- **As the app would.** Products are made and changed through the products service as the user who created the sync, who needs `product:write` (as does anyone who defines the sync or points it at another sheet), with their shops, the company's SKU limit and the audit trail. The company's product field rules apply as in the app: hidden fields are dropped, mandatory fields and required custom fields are required. The Products module must be on.
- **Each row's outcome** goes in an `Import status` column (added after the last heading when missing): `Created 2026-11-17`, `Updated …`, `In sync`, or `Error: …` with the reason. A refused row is left alone and the others go ahead. A status cell is written only when its text changes, so a sheet already in sync costs one read.
- **Pacing.** A run asks the products service about up to 200 rows, made or refused, and stops asking after 2½ minutes, well inside its lease; the rest wait for the next run, which comes at once when this one made or changed something (otherwise at the sync's interval). Once the service refuses a new product outright (the plan's SKU limit, the subscription, the shop), the run asks about no more new ones and marks each with that reason. A tab may hold up to 20,000 rows.

### Email from a workflow: `smtp.send`

A workflow step that sends a plain-text email through an SMTP connection, to addresses the workflow's author chose: the accounts team, the owner, a shared inbox.

```json
{ "type": "smtp.send", "params": { "connection": "mail", "to": "accounts@example.com, owner@example.com", "subject": "Invoice {{invoice.number}} is overdue", "text": "{{customer.name}} owes {{invoice.balance}}, due {{invoice.dueDate}}." } }
```

- **`to`** is one to ten addresses, separated by commas. A field such as `{{customer.email}}` is not filled in here: messages to customers go through `notify.customer`, which checks consent and the send window.
- **`subject`** (one line, at most 200 characters) **and `text`** (at most 6,000) may name the same fields as a webhook body. A field with no value leaves its place empty, and a field's value never adds a header to the message.
- **The message** is plain text, from the connection's mailbox. It carries `Auto-Submitted: auto-generated` (RFC 3834), so a vacation responder does not answer it, and the run's `X-Correlation-Id`.
- **Save-time checks** (422): `BAD_MAIL` for recipients that are not addresses, or an empty or oversized subject or text; `UNKNOWN_FIELD` and `BAD_TEMPLATE` as for a webhook body; `UNKNOWN_CONNECTION` and `CONNECTION_KIND` for a connection that is missing or not a mail server. The config compatibility check reports a stored step with a field this release lacks as `degraded`.
- **Delivery** goes through the connector runner as for any connector: entitlement, rate limit, egress, retries, and the execution history, which shows the connection and who the message was to, never its text.
  - It is at least once: a run retried after a timeout may send the message again.
  - When the server takes some recipients and refuses others, the run fails and says which. It is not retried, since the others have the message.

## Rules every connector follows

- **Outbound HTTP** goes through `src/common/net/safe-egress.ts` (`safeRequest` / `safePostJson`). It allows HTTPS only, on hosts in `WEBHOOK_EGRESS_ALLOWED_HOSTS`. Every resolved address must be public, and the connection is pinned to it. Redirects are re-checked. A request has a 5 s timeout and size limits. Never call `fetch` directly.
- **Credentials** come from the tenant secret vault, never from parameters. Configuration refers to them as `{{secret:NAME}}`. Check the destination with `assertAllowedUrl` before revealing a secret, and never put a secret value in `detail`. Saving a workflow with a plaintext credential gives 422 `PLAINTEXT_CREDENTIAL`.
- **Saved connections:** a connector may target one (`/integrations/connections`) instead of a URL. Its headers hold only secret references.
- **Plans (#240):** changing the integration hub (connections, vault secrets, syncs, retrying an execution) needs a paid plan; reading it does not, so a company that downgrades still sees what it set up.
  - Trial: 403 `PLAN_FEATURE_REQUIRED`, `details.feature: 'integrations'`.
  - Pro: one connection (`PLAN_LIMITS.PRO.maxIntegrations`); the second is 403 `PLAN_LIMIT_REACHED`, `details: { limit: 1, plan: 'PRO' }`.
  - Plus: three connections (`PLAN_LIMITS.PLUS.maxIntegrations`); the fourth is 403 `PLAN_LIMIT_REACHED`, `details: { limit: 3, plan: 'PLUS' }`. The per-company abuse limit `MAX_CONNECTIONS_PER_COMPANY` still applies on top.
  - A company already over its plan's limit keeps its connections; only adding one is refused.
- **OAuth 2.0 client credentials:** a connection may carry `auth: { type: 'oauth2_client_credentials', tokenUrl, clientId, clientSecret: '{{secret:NAME}}', scope?, audience? }` instead of an `Authorization` header.
  - The client secret must be a vault reference; a plain value is refused with `PLAINTEXT_CREDENTIAL`.
  - Before any secret is revealed, the token endpoint must pass the same egress check as the destination.
  - The token request uses HTTP Basic client authentication (RFC 6749 §2.3.1) and follows no redirect, since that would resend the credentials.
  - The token is cached in the process only, never in Redis or the database, until a minute before it expires. Changing the connection's auth settings drops it.
  - When the destination answers 401, the connector drops the token, gets a fresh one, and retries once.
  - A token-endpoint failure is retried only on network errors, 5xx and 429. It never echoes the secret or the token.
  - Connection tests use the same path.
- **Retries:** set `retryable: true` only for transient failures. Anything that needs a person (a bad destination, a missing secret or connection, a 4xx) is final.

## Adding a connector

1. **Implement** `WorkflowAction` with `type`, `executable: true`, a strict `contract`, and `execute(ctx, params)` returning an `ActionResult`. Follow the rules above.
2. **Register** it in `ActionRegistry`'s constructor, with an `@Optional()` dependency if it needs one. Without the dependency, register a `DeferredAction` for the type.
3. **Test** it with the kit (`src/common/workflow-engine/connectors/connector-test-kit.ts`):

   ```ts
   const http = fakeHttp([{ status: 503 }, { status: 200 }]);
   const action = new MyAction(policyFor('api.example.com'), http.deps);
   expect(await runConnector(action, { url: 'https://api.example.com/x' })).toMatchObject({ retryable: true });
   ```

   `runConnector` validates the parameters against the action's contract before running it, so a test can't pass with parameters a saved workflow would be refused for. `fakeHttp` records every request (method, URL, headers, body), and `policyFor` builds an egress policy for the given hosts.
4. **End to end:** see `test/connector-runner.e2e-spec.ts` for running through the real outbox and relay.

## Existing adapters

| Type | What it does | Parameters |
|---|---|---|
| `webhook` (v1) | POSTs `{ version: 1, event: 'workflow.action', context }` as JSON, or the node's `body` template filled in, with `X-SoftdigitIMS-Webhook-Version` | `url`, or `connection` + `path`; `headers`; `body` |
| `crm.update` (v1) | Adds a customer activity entry | `note`, `type` |
| `pdf.generate` (v1) | Renders the invoice PDF | none |
| `ai.summary` (v1) | Proposes an AI summary, pending approval | none |
| `shopify.product.sync` (v1) | Creates or updates the product's Shopify variant: SKU and price (a product sync) | `connection` |
| `shopify.inventory.sync` (v1) | Sets the product's on-hand stock at a Shopify location (a stock sync) | `connection`, `locationId` |
| `shopify.orders.import` (v1) | Imports the store's new orders as sales orders in a shop (an order sync) | `connection`, `shopId` |
| `shopify.invoice.sync` (v1) | Sends an invoice to Shopify as an order, then marks it paid or cancels it (an invoice sync) | `connection` |
| `woocommerce.product.sync` (v1) | Creates or updates the product's WooCommerce product or variation: SKU and regular price (a product sync) | `connection` |
| `woocommerce.inventory.sync` (v1) | Sets the stock the store may sell of the product (a stock sync) | `connection` |
| `woocommerce.orders.import` (v1) | Imports the store's new sales as sales orders in a shop (an order sync) | `connection`, `shopId` |
| `woocommerce.invoice.sync` (v1) | Sends an invoice to WooCommerce as an order, then completes or cancels it (an invoice sync) | `connection` |
| `zoho.invoice.sync` (v1) | Sends an invoice to Zoho Books under its number, with its contact, items and GST, then records its payments or voids it (an invoice sync) | `connection`, `taxes` |
| `smtp.send` (v1) | Sends a plain-text email through the company's own mail server, to addresses the workflow names | `connection`, `to`, `subject`, `text` |
| `razorpay.payment-link.sync` (v1) | Makes a Razorpay payment link for an invoice's balance, then cancels or replaces it as the invoice changes (an invoice sync) | `connection` |
| `razorpay.payments.import` (v1) | Records captured Razorpay payments as payment receipts against their invoices (a payment sync) | `connection` |
| `razorpay.statement.import` (v1) | Imports the Razorpay account's payments, refunds, settlements, fees and GST into its clearing bank account (a settlement sync) | `connection`, `bankAccountId` |
| `google-sheets.invoices.sync` (v1) | Writes the company's changed invoices to a Google Sheets tab, a row per invoice (an invoice sync) | `connection` |
| `google-sheets.stock.sync` (v1) | Rewrites a Google Sheets tab with one shop's stock, a row per product (a stock sync) | `connection` |
| `google-sheets.products.import` (v1) | Creates and updates the company's products from the rows of a Google Sheets tab (a product sync) | `connection` |

Email and WhatsApp messages to customers are sent by the customer dispatch pipeline (`notify.customer`), not as connectors: it checks consent and the send window, and sends from the company's sender email. `smtp.send` is for the company's own people and systems. Razorpay is also the platform's own billing provider; that is separate from a tenant's Razorpay connection, which uses the company's own key. Adapters for tenant-owned WhatsApp accounts are future connectors under these same rules.
