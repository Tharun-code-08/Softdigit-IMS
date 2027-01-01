import { emailOf, facts, indiaTime, isRow, phoneOf, plain, type Connector, type Row } from './connector';

/**
 * JustDial. NOT CONFIRMED: JustDial publishes no format. A shop's contact at JustDial enters our address, and integrators
 * say that each lead then comes as a GET with these fields in the address, or as a POST, and that the answer RECEIVED is
 * expected: https://help.leadsquared.com/integrate-justdial-with-leadsquared/ (GET), https://docs.callmitra.ai/integrations/justdial
 * (GET or POST, RECEIVED, `leadid`, `leadtype`, `dncmobile`). So any usual name of a field is taken, and when none fits the
 * shop is told which names came: that is what is needed to put it right.
 */
const NAMES = {
  id: ['leadid', 'enquiryid', 'inquiryid', 'id'],
  name: ['name', 'customername', 'custname', 'callername', 'fullname'],
  phone: ['mobile', 'mobileno', 'mobilenumber', 'phone', 'phoneno', 'phonenumber', 'contact', 'contactno', 'callermobile'],
  email: ['email', 'emailid', 'mail'],
  category: ['category', 'categoryname', 'searchcategory', 'product', 'service'],
  message: ['message', 'requirement', 'remarks', 'query', 'enquiry', 'description'],
  city: ['city', 'cityname'],
  area: ['area', 'brancharea', 'locality'],
  pincode: ['pincode', 'branchpin', 'pin'],
} as const;

/** "Lead_ID" and "leadid" are the same field. What is packed in an object is taken out of it. */
function flat(...parts: Row[]): Map<string, unknown> {
  const fields = new Map<string, unknown>();
  const take = (row: Row, deeper: boolean) => {
    for (const [name, value] of Object.entries(row)) {
      if (isRow(value)) {
        if (deeper) take(value, false);
      } else if (!Array.isArray(value)) fields.set(name.toLowerCase().replace(/[^a-z0-9]/g, ''), value);
    }
  };
  for (const part of parts) take(part, true);
  return fields;
}

export const JUSTDIAL: Connector = {
  key: 'justdial',
  name: 'JustDial',
  received: 'RECEIVED',
  receive(body, query) {
    const fields = flat(query, body);
    const of = (names: readonly string[], most: number) => names.map((name) => plain(fields.get(name), most)).find(Boolean) ?? null;
    // Somebody tries the address: nothing to take, and nothing wrong.
    if (fields.size === 0) return { enquiries: [] };
    const { phone, asTyped } = phoneOf(...NAMES.phone.map((name) => fields.get(name)));
    const email = emailOf(...NAMES.email.map((name) => fields.get(name)));
    const named = of(NAMES.name, 120);
    const unreadable = !phone && !email && !asTyped;
    const names = [...fields.keys()].filter(Boolean).slice(0, 15).map((name) => name.slice(0, 30)).join(', ');
    const problem = unreadable ? { problem: `JustDial sent an enquiry without a phone number or email that we could find. It had these fields: ${names}. Send this line to SoftDigit.` } : {};
    if (unreadable && !named) return { enquiries: [], ...problem };
    const category = of(NAMES.category, 100);
    const title = plain(fields.get('prefix'), 10);
    return {
      ...problem,
      enquiries: [{
        id: of(NAMES.id, 200),
        at: indiaTime([plain(fields.get('date'), 40), plain(fields.get('time'), 20)].filter(Boolean).join(' ')),
        name: named && title ? `${title} ${named}`.slice(0, 120) : named,
        phone,
        email,
        city: of(NAMES.city, 80),
        product: category,
        category,
        message: of(NAMES.message, 1000),
        more: facts(
          ['Company', plain(fields.get('company'), 200)],
          ['Area', of(NAMES.area, 120)],
          ['PIN code', of(NAMES.pincode, 20)],
          ['Kind of enquiry', plain(fields.get('leadtype'), 60)],
          ['On the do-not-disturb list', plain(fields.get('dncmobile'), 5) === '1' ? 'Yes' : null],
          ['Phone as typed', asTyped],
        ),
      }],
    };
  },
};
