import { asJson, emailOf, facts, indiaDay, indiaTime, isRow, MarketplaceRefusal, phoneOf, plain, readable, type Answer, type Connector, type Enquiry, type Row } from './connector';

/**
 * TradeIndia's "My Inquiry API". NOT CONFIRMED: TradeIndia describes it only inside the seller's own account (My Profile,
 * Inquiries & Contacts, My Inquiry API), with the address, `userid`, `profile_id`, `key`, `from_date` and `to_date` as
 * yyyy-mm-dd, and `limit` and `page_no`. The names of the fields in the answer come from published connectors of others,
 * https://github.com/scidecs/odoo-indiamart-leads among them, so several names are tried for each. To be checked with a
 * shop's own account before it is switched on for others.
 */
const ADDRESS = 'https://www.tradeindia.com/utils/my_inquiry.html';
const DAY = 86_400_000;
const PAGE = 100;
const MOST_PAGES = 10;
const LISTS = ['data', 'inquiries', 'inquiry', 'leads', 'results', 'result', 'response', 'RESPONSE'];

const first = (row: Row, names: string[], most: number): string | null => names.map((name) => plain(row[name], most)).find(Boolean) ?? null;

export function tradeindiaEnquiry(row: Row): Enquiry | null {
  const id = first(row, ['rfi_id', 'inquiry_id', 'enquiry_id', 'id'], 200);
  const { phone, asTyped } = phoneOf(row.sender_mobile, row.mobile, row.sender_other_mobiles, row.landline_number, row.sender_phone, row.phone);
  const email = emailOf(row.sender_email, row.email, row.sender_other_emails);
  if (!id && !phone && !email) return null;
  const country = first(row, ['sender_country', 'country'], 60);
  return {
    id,
    at: indiaTime([first(row, ['generated_date', 'inquiry_date', 'date'], 40), first(row, ['generated_time', 'inquiry_time', 'time'], 20)].filter(Boolean).join(' ')),
    name: first(row, ['sender_name', 'name'], 120),
    phone,
    email,
    city: first(row, ['sender_city', 'city'], 80),
    product: first(row, ['product_name', 'product', 'subject'], 200),
    category: null,
    message: first(row, ['message', 'inquiry_message', 'description', 'subject'], 1000),
    more: facts(
      ['Kind of enquiry', first(row, ['inquiry_type', 'source'], 60)],
      ['Company', first(row, ['sender_co', 'sender_company', 'company'], 200)],
      ['Quantity', first(row, ['quantity', 'qty'], 100)],
      ['Value of the order', first(row, ['order_value_min', 'order_value'], 100)],
      ['Address', first(row, ['address', 'sender_address'], 300)],
      ['State', first(row, ['sender_state', 'state'], 80)],
      ['Country', country && /^(in|india)$/i.test(country) ? null : country],
      ['Phone as typed', asTyped],
    ),
  };
}

/** One without a number of its own and without a time is known again by the day it was listed under. */
const numbered = (one: Enquiry, day: string): Enquiry => (one.id || one.at ? one : { ...one, id: JSON.stringify([day, one.name, one.phone, one.email, one.product, one.message]) });

function rowsOf({ status, text }: Answer): Row[] {
  if (status === 401 || status === 403) throw new MarketplaceRefusal('KEY');
  if (status === 429) throw new MarketplaceRefusal('WAIT');
  if (status < 200 || status >= 300) throw new MarketplaceRefusal('DOWN');
  const body = asJson(text);
  if (Array.isArray(body)) return body.filter(isRow);
  if (isRow(body)) {
    const list = LISTS.map((name) => body[name]).find(Array.isArray);
    if (list) return (list as unknown[]).filter(isRow);
  }
  // No list: a sentence, by itself or in an object. Only a short one is read: a whole web page is no answer.
  // An object without a list and without a sentence has names we do not know: that is not "nothing".
  const said = isRow(body) ? (first(body, ['message', 'msg', 'error'], 200) ?? '<') : text.length < 300 ? (plain(text, 300) ?? '') : '<';
  if (said === '' || /^\W*no\b/i.test(said)) return [];
  if (/\b(key|user ?id|profile|credential|login|account)/i.test(said) && /invalid|incorrect|wrong|not match|mismatch|unauthori|expired|denied|not valid/i.test(said)) throw new MarketplaceRefusal('KEY');
  throw new MarketplaceRefusal('ODD');
}

export const TRADEINDIA: Connector = {
  key: 'tradeindia',
  name: 'TradeIndia',
  fetch: {
    keys: [
      { name: 'userId', label: 'User ID', pattern: /^[\w-]{1,40}$/ },
      { name: 'profileId', label: 'Profile ID', pattern: /^[\w-]{1,40}$/ },
      { name: 'key', label: 'Key', pattern: /^\S{8,200}$/ },
    ],
    everyMinutes: 10,
    // It is asked for whole days, so the day before is read again for the first two hours of a new one.
    overlapMinutes: 120,
    async read(ask, { userId, profileId, key }, from, to) {
      const found: Enquiry[] = [];
      const last = indiaDay(to);
      for (let at = from.getTime(), day = indiaDay(from); day <= last; at += DAY, day = indiaDay(new Date(at))) {
        const seen = new Set<string>();
        for (let page = 1; page <= MOST_PAGES; page += 1) {
          const rows = rowsOf(await ask(ADDRESS, { userid: userId, profile_id: profileId, key, from_date: day, to_date: day, limit: String(PAGE), page_no: String(page) }));
          // The same page again: it does not turn pages as we think it does.
          const fresh = rows.filter((row) => !seen.has(JSON.stringify(row)));
          for (const row of fresh) seen.add(JSON.stringify(row));
          found.push(...readable(fresh, tradeindiaEnquiry).map((one) => numbered(one, day)));
          if (rows.length < PAGE || fresh.length === 0) break;
        }
      }
      return found;
    },
  },
};
