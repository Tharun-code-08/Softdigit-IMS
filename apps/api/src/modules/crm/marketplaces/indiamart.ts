import { asJson, emailOf, facts, indiaClock, indiaDay, indiaTime, isRow, MarketplaceRefusal, phoneOf, plain, type Answer, type Connector, type Enquiry, type Row } from './connector';

/**
 * IndiaMART. Both ways carry the same record, and both are described by IndiaMART:
 * - Push, one enquiry at once to our address: https://help.indiamart.com/knowledge-base/integration-of-indiamarts-lead-manager-crm-push-api-with-third-party-crms-real-time-push-of-leads
 *   Only the status 200 counts as received. Others are sent again, and after 48 hours of them IndiaMART switches the push off.
 * - Pull, fetched with the seller's key: https://help.indiamart.com/knowledge-base/lms-crm-integration-v2
 *   One call in 5 minutes, at most 7 days in one call; more than 5 in a minute blocks the key for 15 minutes.
 */
const ADDRESS = 'https://mapi.indiamart.com/wservce/crm/crmListing/v2/';
/** What a caller gets when a name was not given. */
const NO_NAME = 'IndiaMART Buyer';
const KIND: Readonly<Record<string, string>> = { W: 'Direct enquiry', B: 'Buy lead', P: 'Phone call', BIZ: 'Looked at your catalogue', WA: 'WhatsApp enquiry' };
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "01-Jan-202209:00:00", day and clock without a space: the page also names another form, but its examples use this one. */
export function indiamartTime(at: Date): string {
  const [year, month, day] = indiaDay(at).split('-');
  return `${day}-${MONTH[Number(month) - 1]}-${year}${indiaClock(at)}`;
}

export function indiamartEnquiry(row: Row): Enquiry | null {
  const id = plain(row.UNIQUE_QUERY_ID, 200);
  const { phone, asTyped } = phoneOf(row.SENDER_MOBILE, row.SENDER_MOBILE_ALT, row.SENDER_PHONE, row.SENDER_PHONE_ALT);
  const email = emailOf(row.SENDER_EMAIL, row.SENDER_EMAIL_ALT);
  if (!id && !phone && !email) return null;
  const name = plain(row.SENDER_NAME, 120);
  const kind = plain(row.QUERY_TYPE, 20);
  return {
    id,
    at: indiaTime(plain(row.QUERY_TIME, 40)),
    name: name === NO_NAME ? null : name,
    phone,
    email,
    city: plain(row.SENDER_CITY, 80),
    product: plain(row.QUERY_PRODUCT_NAME, 200),
    category: plain(row.QUERY_MCAT_NAME, 100),
    message: plain(row.QUERY_MESSAGE, 1000) ?? plain(row.SUBJECT, 1000),
    more: facts(
      ['Kind of enquiry', kind && (KIND[kind] ?? kind)],
      ['Company', plain(row.SENDER_COMPANY, 200)],
      ['Address', plain(row.SENDER_ADDRESS, 300)],
      ['State', plain(row.SENDER_STATE, 80)],
      ['Country', plain(row.SENDER_COUNTRY_ISO, 10) === 'IN' ? null : plain(row.SENDER_COUNTRY_ISO, 10)],
      ['Length of the call', plain(row.CALL_DURATION, 40)],
      ['Phone as typed', asTyped],
    ),
  };
}

/** The records of an answer. The page says what the codes mean; the body's own comes before the one of the web server. */
function rowsOf({ status, text }: Answer): Row[] {
  const body = asJson(text);
  const code = Number(isRow(body) && body.CODE !== undefined ? body.CODE : status);
  // "There are no leads in the given time duration". An empty answer with 204 says the same.
  if (code === 204) return [];
  if (code === 401 || code === 403) throw new MarketplaceRefusal('KEY');
  if (code === 429) throw new MarketplaceRefusal('WAIT');
  if (code !== 200) throw new MarketplaceRefusal('DOWN');
  if (!isRow(body) || !Array.isArray(body.RESPONSE)) throw new MarketplaceRefusal('ODD');
  return body.RESPONSE.filter(isRow);
}

export const INDIAMART: Connector = {
  key: 'indiamart',
  name: 'IndiaMART',
  receive(body) {
    // The page shows the record inside a `body`, as part of the whole request.
    const inner = isRow(body.body) ? body.body : body;
    const sent = inner.RESPONSE ?? inner;
    const rows = (Array.isArray(sent) ? sent : [sent]).filter(isRow).slice(0, 100);
    const enquiries = rows.flatMap((row) => indiamartEnquiry(row) ?? []);
    return { enquiries, ...(enquiries.length < rows.filter((row) => Object.keys(row).length > 0).length ? { problem: 'IndiaMART sent an enquiry we could not read. Look for it in your Lead Manager at IndiaMART.' } : {}) };
  },
  fetch: {
    keys: [{ name: 'key', label: 'CRM key (Pull API)', pattern: /^\S{8,200}$/ }],
    // IndiaMART allows one call in 5 minutes and recommends one in 10 to 15.
    everyMinutes: 10,
    overlapMinutes: 5,
    async read(ask, { key }, from, to) {
      const answer = await ask(ADDRESS, { glusr_crm_key: key, start_time: indiamartTime(from), end_time: indiamartTime(to) });
      return rowsOf(answer).flatMap((row) => indiamartEnquiry(row) ?? []);
    },
  },
};
