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
  // What the phone app does in the CRM is done once for each key (`x-idempotency-key`), and a call can say when it was made.
  'crm',
  // Search and pages on every document list, people by their phone number, `shop_id` on quotes and returns, and the filters and parties of payments.
  'document-search',
  // Changing a draft order or quote: a preview of it, the refusal RECORD_CHANGED, and the GST of lines sent without a rate.
  'edit-drafts',
  // POST /assistant/photos takes `background`: the paper is read after the upload was answered, a notification says when it is done, and the setting `assistantNotices` switches its push off.
  'paper-jobs',
  // POST /products without productCode gives the product the next code of the company's series.
  'product-code',
  // PATCH /products/:id/shops/:shopId/levels sets the minimum, maximum and reorder quantity of one shop.
  'product-levels',
  // POST /payments/:id/reverse takes a customer receipt back, and no figure or list counts it as received any more.
  'reverse-receipt',
  // POST /assistant/chats/turns/stop stops a question by its `clientKey`, and the progress of a question says in words what it looks at.
  'stop-question',
  // GET /pos/sales, the bills of the till on one day.
  'till-sales',
];
