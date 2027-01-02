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
  // Cash expenses: POST, GET and GET .../approvers on /accounting/cash-expenses, saved once for each key, and the refusals
  // APPROVER_REQUIRED and DAY_COUNTED. The store closing takes them, and suppliers paid from the drawer, off the cash it
  // expects: `cashExpenses` on GET /store-closings.
  'cash-expense',
  // What the phone app does in the CRM is done once for each key (`x-idempotency-key`), and a call can say when it was made.
  'crm',
  // Comments and files on damage reports: /damaged-stock/:id/comments.
  'damage-files',
  // Search and pages on every document list, people by their phone number, `shop_id` on quotes and returns, and the filters and parties of payments.
  'document-search',
  // Changing a draft order or quote: a preview of it, the refusal RECORD_CHANGED, and the GST of lines sent without a rate.
  'edit-drafts',
  // `take` and `cursor` on GET /accounting/reports/general-ledger: pages, newest line first, with the balances of the whole range.
  'ledger-pages',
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
  // Comments and files on supplier bills: /supplier-bills/:id/comments.
  'supplier-bill-files',
  // GET /pos/sales, the bills of the till on one day.
  'till-sales',
  // `unpaid=true` on GET /invoices and GET /supplier-bills: issued, or paid in part.
  'unpaid-bills',
];
