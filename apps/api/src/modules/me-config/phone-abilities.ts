/**
 * What this server can do that an older one cannot, by name, for the phone app (`serverCan` in GET /me/config). A phone
 * can be newer than the server it talks to, and an older server refuses a field it does not know: so the app asks for
 * the name first, and leaves the button out when it is missing.
 *
 * One line for each name, in the order of the alphabet, with what it promises beside it. A name is added in the same
 * change as everything it promises, and stays for as long as an app in use may ask for it.
 */
export const PHONE_ABILITIES: readonly string[] = [
  // `shop_id` on GET /alerts: the newest alerts of one shop.
  'alerts-by-shop',
  // A question or a photo in the chat takes the `page` it was asked on, for every kind of record, and keeps it when it is asked again; an answer names its `records`.
  'ask-about-records',
  // Each row of GET /barcodes says the unit it stands for (`unit`), as a scan does, and its pages do not shift.
  'barcode-units',
  // `cashAtZero=true` on GET /accounting/reports/trial-balance: also the cash and bank accounts that are empty and did not move in the period.
  'cash-at-zero',
  // Cash expenses: POST, GET and GET .../approvers on /accounting/cash-expenses, saved once for each key, and the refusals
  // APPROVER_REQUIRED and DAY_COUNTED. The store closing takes them, and suppliers paid from the drawer, off the cash it
  // expects: `cashExpenses` on GET /store-closings.
  'cash-expense',
  // POST /stocktakes/:id/lines takes many counted numbers at once, each with the moment it was counted, and GET /stocktakes/counters lists who may
  // count in a shop.
  'count-lines',
  // What the phone app does in the CRM is done once for each key (`x-idempotency-key`), and a call can say when it was made.
  'crm',
  // Comments and files on damage reports: /damaged-stock/:id/comments.
  'damage-files',
  // DELETE /damaged-stock/:id and /stock-transfers/:id take a draft away. The request a transfer was made from is open again.
  'delete-stock-drafts',
  // Search and pages on every document list, people by their phone number, `shop_id` on quotes and returns, and the filters and parties of payments.
  'document-search',
  // Changing a draft order or quote: a preview of it, the refusal RECORD_CHANGED, and the GST of lines sent without a rate.
  'edit-drafts',
  // `take` and `cursor` on GET /accounting/reports/general-ledger: pages, newest line first, with the balances of the whole range.
  'ledger-pages',
  // What is ordered counts: GET /reports/low-stock (with `page`) and /reports/reorder-intelligence say for each product what is on order (of the last
  // 90 days), on a draft order and asked for, its reorder quantity and its last supplier, and POST /material-requests/reorder-check leaves out what is on the way.
  'order-low-stock',
  // What is low is ordered once: `lowStockSeen` on POST /purchase-orders and /material-requests, with the refusal ORDERED_MEANWHILE when somebody else has
  // ordered it since, and GET /reports/low-stock/:productId, the same figures for one product, also while it is not low.
  'order-once',
  // `lifecycle=TO_RECEIVE` on GET /purchase-orders: the confirmed orders with something still to come.
  'orders-to-receive',
  // POST /assistant/photos takes `background`: the paper is read after the upload was answered, a notification says when it is done, and the setting `assistantNotices` switches its push off.
  'paper-jobs',
  // People: GET /users/invitations and cancelling one; POST /users/invite once for each key, with a clear answer when the mail
  // did not go; POST /users/:id/switch-off, also after the plan has ended; `membershipUpdatedAt` on GET /users/:id; and
  // `mayChangeLogins` in this answer. Inviting, a new role and switching on ask for a step-up pass.
  'people',
  // POST /products without productCode gives the product the next code of the company's series.
  'product-code',
  // PATCH /products/:id/shops/:shopId/levels sets the minimum, maximum and reorder quantity of one shop.
  'product-levels',
  // POST /payments/:id/reverse takes a customer receipt back, and no figure or list counts it as received any more.
  'reverse-receipt',
  // POST /assistant/chats/turns/stop stops a question by its `clientKey`, and the progress of a question says in words what it looks at.
  'stop-question',
  // Comments and files on supplier bills: /supplier-bills/:id/comments.
  'supplier-bill-files',
  // GET /quotations and /quotations/:id for everybody who may see the requests for prices (rfq:read).
  'supplier-quotes',
  // GET /pos/sales, the bills of the till on one day.
  'till-sales',
  // `unpaid=true` on GET /invoices and GET /supplier-bills: issued, or paid in part.
  'unpaid-bills',
];

/**
 * Named beside them only while MOBILE_APP_CERTS is set: the sign-in comes back by itself on a new phone. POST
 * /auth/mobile/restore-key/options and /restore-key make a key, /restore/start and /restore sign in with it, and GET
 * /auth/sessions says `restored`.
 */
export const RESTORE_SIGN_IN = 'restore-sign-in';
