import { indiaTime, MarketplaceRefusal, phoneOf, plain, type Answer, type Keys } from './connector';
import { INDIAMART, indiamartTime } from './indiamart';
import { JUSTDIAL } from './justdial';
import { MARKETPLACES } from './registry';
import { TRADEINDIA } from './tradeindia';
import { MARKETPLACE_SOURCES } from '../setup/crm-setup.schema';

const answer = (body: unknown, status = 200): Answer => ({ status, text: typeof body === 'string' ? body : JSON.stringify(body) });
const refusal = async (work: Promise<unknown>) => work.then(() => 'none', (error: unknown) => (error instanceof MarketplaceRefusal ? error.why : error));
const [from, to] = [new Date('2027-01-01T18:00:00Z'), new Date('2027-01-02T03:30:00Z')];

/** As on IndiaMART's page, with made-up people. */
const LEAD = {
  UNIQUE_QUERY_ID: '621654886', QUERY_TYPE: 'B', QUERY_TIME: '2027-01-02 08:17:14', SENDER_NAME: 'Asha', SENDER_MOBILE: '+91-9811100022', SENDER_EMAIL: 'Asha@Example.com', SUBJECT: 'Requirement for bottles', SENDER_COMPANY: 'Asha Traders',
  SENDER_ADDRESS: '', SENDER_CITY: 'Noida', SENDER_STATE: 'Uttar Pradesh', SENDER_PINCODE: '201304', SENDER_COUNTRY_ISO: 'IN', SENDER_MOBILE_ALT: '', SENDER_PHONE: '', SENDER_PHONE_ALT: '', SENDER_EMAIL_ALT: '',
  QUERY_PRODUCT_NAME: 'Mineral Water Bottle', QUERY_MESSAGE: 'I want bottles.<br> Quantity: 100 Piece', QUERY_MCAT_NAME: 'Water Bottles', CALL_DURATION: '', RECEIVER_MOBILE: '',
};

describe('marketplaces', () => {
  it('each has a source of the same key and name in every setup', () => {
    expect(MARKETPLACES.map(({ key, name }) => ({ key, name, active: true }))).toEqual(MARKETPLACE_SOURCES);
  });

  it('reads times of India however they are written, and none from a day alone', () => {
    const at = '2027-01-02T08:35:05.000Z';
    for (const text of ['2027-01-02 14:05:05', '02-01-2027 14:05:05', '2 January 2027 02:05:05 PM', '02-Jan-2027 14:05:05']) expect(indiaTime(text)?.toISOString()).toBe(at);
    expect([indiaTime('2027-01-02'), indiaTime('yesterday'), indiaTime('2027-15-45 10:00'), indiaTime(null)]).toEqual([null, null, null, null]);
  });

  it('takes web code out of a text and keeps a comparison in it', () => {
    expect(plain('<p>Need &amp; price</p><a href="tel:1">call</a>\r\n  size < 5 &copy;', 200)).toBe('Need & price\ncall\nsize < 5 &copy;');
    expect([plain(42, 10), plain({}, 10), plain('  ', 10)]).toEqual(['42', null, null]);
    // A tag inside a tag leaves no tag behind, and somebody who nests them without end gets an answer too.
    expect(plain('<scr<b>ipt>alert(1)</scr</b>ipt>Chairs', 200)).toBe('alert(1)Chairs');
    expect(plain('<a'.repeat(9_000) + '>'.repeat(2_000), 200)).toEqual(expect.any(String));
  });

  it('finds the first number that can be rung, and keeps what nobody can read as typed', () => {
    expect(phoneOf('', '0120-2222222, 9811100022')).toEqual({ phone: '+919811100022', asTyped: null });
    expect(phoneOf('0120-2222222')).toEqual({ phone: null, asTyped: '0120-2222222' });
    expect(phoneOf(9811100022)).toEqual({ phone: '+919811100022', asTyped: null });
  });
});

describe('IndiaMART', () => {
  const keys: Keys = { key: 'a+b/c==12345' };

  it('reads an enquiry that is pushed', () => {
    const { enquiries, problem } = INDIAMART.receive!({ CODE: 200, STATUS: 'SUCCESS', RESPONSE: LEAD }, {});
    expect(problem).toBeUndefined();
    expect(enquiries).toEqual([{
      id: '621654886', at: new Date('2027-01-02T02:47:14Z'), name: 'Asha', phone: '+919811100022', email: 'asha@example.com', city: 'Noida', product: 'Mineral Water Bottle', category: 'Water Bottles', message: 'I want bottles.\nQuantity: 100 Piece',
      more: [{ question: 'Kind of enquiry', answer: 'Buy lead' }, { question: 'Company', answer: 'Asha Traders' }, { question: 'State', answer: 'Uttar Pradesh' }],
    }]);
  });

  it('reads the record also as a list and inside the whole request, and knows its stand-in for a name', () => {
    expect(INDIAMART.receive!({ RESPONSE: [LEAD, { ...LEAD, UNIQUE_QUERY_ID: '2' }] }, {}).enquiries.map((one) => one.id)).toEqual(['621654886', '2']);
    expect(INDIAMART.receive!({ method: 'POST', body: { CODE: 200, RESPONSE: { ...LEAD, SENDER_NAME: 'IndiaMART Buyer' } } }, {}).enquiries[0]!.name).toBeNull();
  });

  it('says so when an enquiry cannot be read, and nothing about an empty try', () => {
    expect(INDIAMART.receive!({ RESPONSE: { SOMETHING: 'else' } }, {})).toEqual({ enquiries: [], problem: expect.stringContaining('could not read') });
    expect(INDIAMART.receive!({}, {})).toEqual({ enquiries: [] });
  });

  it('asks with the times as in the examples of the page', async () => {
    expect(indiamartTime(new Date('2027-01-31T18:30:00Z'))).toBe('01-Feb-202700:00:00');
    const ask = jest.fn().mockResolvedValue(answer({ CODE: 200, STATUS: 'SUCCESS', RESPONSE: [LEAD] }));
    expect(await INDIAMART.fetch!.read(ask, keys, from, to)).toHaveLength(1);
    expect(ask.mock.calls).toEqual([['https://mapi.indiamart.com/wservce/crm/crmListing/v2/', { glusr_crm_key: keys.key, start_time: '01-Jan-202723:30:00', end_time: '02-Jan-202709:00:00' }]]);
  });

  it.each<[string, Answer, string]>([
    ['a wrong key', answer({ CODE: 401, STATUS: 'FAILURE', MESSAGE: 'Pull API Key that you are using is incorrect' }), 'KEY'],
    ['too many calls', answer({ CODE: 429, STATUS: 'FAILURE', RESPONSE: [] }), 'WAIT'],
    ['too many calls, by the web server', answer('slow down', 429), 'WAIT'],
    ['a fault of theirs', answer({ CODE: 500, STATUS: 'FAILURE' }), 'DOWN'],
    ['a web page', answer('<html></html>'), 'ODD'],
    ['records with other names', answer({ CODE: 200, RESPONSE: [{ QUERY: '1' }] }), 'ODD'],
  ])('knows %s', async (_what, said, why) => {
    expect(await refusal(INDIAMART.fetch!.read(async () => said, keys, from, to))).toBe(why);
  });

  it('takes "no leads" as an answer, not as a refusal', async () => {
    expect(await INDIAMART.fetch!.read(async () => answer({ CODE: 204, STATUS: 'FAILURE', MESSAGE: 'There are no leads in the given time duration', RESPONSE: [] }), keys, from, to)).toEqual([]);
  });
});

describe('TradeIndia', () => {
  const keys: Keys = { userId: '1', profileId: '2', key: 'made-up-key' };
  const row = (id: number) => ({ rfi_id: id, sender_name: 'Ravi', sender_co: 'Ravi Stores', sender_mobile: '<a href="tel:+919811100033">+919811100033</a>', sender_city: 'Madurai', product_name: 'Steel racks', message: 'Need 20', generated_date: '2 January 2027', generated_time: '08:10:00', inquiry_type: 'DIRECT_INQ' });

  it('asks day by day in India, and page by page', async () => {
    const asked: string[] = [];
    const found = await TRADEINDIA.fetch!.read(async (_address, query) => {
      asked.push(`${query.from_date} ${query.to_date} ${query.page_no}`);
      const first = Array.from({ length: 100 }, (_, at) => row(at));
      return answer(query.from_date === '2027-01-01' ? [] : query.page_no === '1' ? first : [row(100)]);
    }, keys, from, to);
    expect(asked).toEqual(['2027-01-01 2027-01-01 1', '2027-01-02 2027-01-02 1', '2027-01-02 2027-01-02 2']);
    expect(found).toHaveLength(101);
    expect(found[0]).toMatchObject({ id: '0', at: new Date('2027-01-02T02:40:00Z'), name: 'Ravi', phone: '+919811100033', city: 'Madurai', product: 'Steel racks', message: 'Need 20' });
  });

  it('stops when every page is the same', async () => {
    const ask = jest.fn().mockResolvedValue(answer(Array.from({ length: 100 }, (_, at) => row(at))));
    expect(await TRADEINDIA.fetch!.read(ask, keys, to, to)).toHaveLength(100);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it.each<[string, Answer, string]>([
    ['a wrong key', answer({ error: 'Invalid key' }), 'KEY'],
    ['a wrong key, as a sentence', answer('Your userid and profile does not match'), 'KEY'],
    ['a refusal', answer('', 403), 'KEY'],
    ['too many calls', answer('', 429), 'WAIT'],
    ['a fault of theirs', answer('', 502), 'DOWN'],
    ['a list under another name', answer({ inquiry_list: [row(1)] }), 'ODD'],
    ['records with other names', answer([{ buyer: 'Ravi' }]), 'ODD'],
    ['a web page', answer(`<html>${' '.repeat(400)}Invalid key</html>`), 'ODD'],
  ])('knows %s', async (_what, said, why) => {
    expect(await refusal(TRADEINDIA.fetch!.read(async () => said, keys, to, to))).toBe(why);
  });

  it('knows one without a number and a time again by the day it is listed under', async () => {
    const bare = { sender_name: 'Ravi', sender_mobile: '9811100033', product_name: 'Racks' };
    const read = (day: Date) => TRADEINDIA.fetch!.read(async () => answer([bare]), keys, day, day);
    const [first, again, later] = [await read(from), await read(from), await read(to)];
    expect(again[0]!.id).toBe(first[0]!.id);
    expect(later[0]!.id).not.toBe(first[0]!.id);
  });

  it('reads a list in an object, and "no inquiry" as nothing', async () => {
    expect(await TRADEINDIA.fetch!.read(async () => answer({ data: [row(7)] }), keys, to, to)).toHaveLength(1);
    for (const said of ['No inquiry found', '', { message: 'No record' }]) expect(await TRADEINDIA.fetch!.read(async () => answer(said), keys, to, to)).toEqual([]);
  });
});

describe('JustDial', () => {
  const sent = { leadid: 'JD1', leadtype: 'category', prefix: 'Mr', name: 'Karthik', mobile: '9811100044', email: '', date: '2027-01-02', time: '14:05:09', category: 'Furniture Dealers', city: 'Chennai', area: 'Adyar', dncmobile: '1' };

  it.each([['in the address', {}, sent], ['as a body', sent, {}], ['packed, with other spellings', { lead: { Lead_ID: 'JD1', Name: 'Karthik', prefix: 'Mr', 'Mobile No': 9811100044, Category: 'Furniture Dealers', City: 'Chennai', date: '2027-01-02', time: '14:05:09' } }, {}]])('reads an enquiry %s', (_how, body, query) => {
    const { enquiries, problem } = JUSTDIAL.receive!(body, query);
    expect(problem).toBeUndefined();
    expect(enquiries).toHaveLength(1);
    expect(enquiries[0]).toMatchObject({ id: 'JD1', at: new Date('2027-01-02T08:35:09Z'), name: 'Mr Karthik', phone: '+919811100044', email: null, city: 'Chennai', product: 'Furniture Dealers', category: 'Furniture Dealers' });
  });

  it('names the fields, never what is in them, when no number or email is found', () => {
    const { enquiries, problem } = JUSTDIAL.receive!({}, { leadid: 'JD2', name: 'Karthik', telefon: '9811100044' });
    expect(enquiries).toHaveLength(1);
    expect(problem).toContain('leadid, name, telefon');
    expect(problem).not.toMatch(/9811100044|Karthik/);
    expect(JUSTDIAL.receive!({}, { a: 'b' })).toEqual({ enquiries: [], problem: expect.stringContaining('these fields: a.') });
  });

  it('takes nothing when somebody only tries the address', () => {
    expect(JUSTDIAL.receive!({}, {})).toEqual({ enquiries: [] });
  });
});
