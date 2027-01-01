import { guessColumns, headingRow, ownAnswers, readDay, readRow, targetsOf } from './import-rows';

describe('reading a list of leads', () => {
  const headers = ['Visitor name', 'Mobile', 'Firm', 'Interested in', 'Approx budget', 'City', 'Stand staff'];
  it('recognises usual headings and leaves out the rest', () => {
    expect(guessColumns(headers)).toEqual(['name', 'phone', 'organisation', 'need', 'budget', 'city', null]);
    expect(guessColumns(['Phone', 'Mobile'])).toEqual(['phone', null]);
  });
  it('finds the headings under a title, also when the first person fills more cells', () => {
    expect(headingRow([['Our stand'], [], headers, ['Ravi', '9000012345', 'A', 'B', '1', 'Chennai', 'Arun']])).toBe(2);
    expect(headingRow([['a', 'b'], ['c', 'd']])).toBeNull();
  });
  const read = (...cells: string[]) => readRow(cells, guessColumns(headers), 2);
  it('reads a row', () => {
    expect(read('Ganesh Kumar', '90000 11122', 'GK Traders', 'Office table', '₹45,000', 'Chennai', 'Arun')).toMatchObject({ row: 2, name: 'Ganesh Kumar', phone: '90000 11122', budget: '45000', problem: null });
  });
  it('takes the GSTIN of the company', () => {
    const columns = guessColumns(['Name', 'Phone', 'Company', 'GST No']);
    expect(columns).toEqual(['name', 'phone', 'organisation', 'gstin']);
    expect(readRow(['A', '9000012345', 'GK', ' 33abcde1234f1z5 '], columns, 2)).toMatchObject({ gstin: '33ABCDE1234F1Z5', problem: null });
  });
  it('reads deals, days and amounts as people write them', () => {
    const columns = guessColumns(['Name', 'Mobile', 'Deal name', 'Stage', 'Deal value', 'Closing date'], 'deals');
    expect(columns).toEqual(['name', 'phone', 'dealTitle', 'stage', 'worth', 'expectedOn']);
    expect(readRow(['A', "'+91 90000 12345", 'Chairs', 'New', 'Rs. 1,20,000', '05/02/2027'], columns, 2, 'deals')).toMatchObject({ phone: '+91 90000 12345', dealTitle: 'Chairs', stage: 'New', worth: '120000', expectedOn: '2027-02-05', problem: null });
    expect(readRow(['A', '9000012345', '', '', 'much', ''], columns, 2, 'deals').problem).toBe('Worth is not a number');
    expect(readRow(['A', '9000012345', '', '', '', 'soon'], columns, 2, 'deals').problem).toBe('Expected by is not a date');
    expect(['2027-02-01', '1-2-2027', '1 Feb 2027', '01 February, 2027', '31/02/2027', '2/2027', ''].map(readDay)).toEqual(['2027-02-01', '2027-02-01', '2027-02-01', '2027-02-01', null, null, null]);
  });
  it('needs no number for a company, and knows its headings', () => {
    const columns = guessColumns(['Firm', 'GST No', 'City', 'Phone'], 'companies');
    expect(columns).toEqual(['name', 'gstin', 'city', null]);
    expect(readRow(['GK Traders', '', 'Salem', ''], columns, 2, 'companies').problem).toBeNull();
  });
  it('fills the own fields of the shop, each by its type', () => {
    const field = (key: string, type: string, choices: string[] = []) => ({ key, label: key, type, choices, active: true }) as never;
    const fields = [field('visit', 'yes_no'), field('seats', 'number'), field('buyer', 'choice', ['Retailer', 'Dealer']), field('on', 'date'), field('sum', 'calculated')];
    const targets = targetsOf('leads', fields);
    expect(targets.map((one) => one.key).slice(-4)).toEqual(['field:visit', 'field:seats', 'field:buyer', 'field:on']);
    expect(targetsOf('people', fields).some((one) => one.key.startsWith('field:'))).toBe(false);
    expect(targetsOf('leads', fields, new Set(['budget', 'seats'])).map((one) => one.key)).not.toEqual(expect.arrayContaining(['budget', 'field:seats']));
    const { own } = readRow(['A', '9000012345', 'Yes', '1,200', 'dealer', '1/2/2027'], ['name', 'phone', 'field:visit', 'field:seats', 'field:buyer', 'field:on'], 2);
    expect(ownAnswers(fields, own)).toEqual({ visit: true, seats: '1200', buyer: 'Dealer', on: '2027-02-01' });
  });
  it('says what is wrong', () => {
    expect(read('Prakash', '90000 1').problem).toBe('Phone number is not a mobile number');
    expect(read('', '9000066677').problem).toBe('Name is missing');
    expect(read('Asha').problem).toBe('Phone and email are missing');
    expect(read('Asha', '9000044455', '', '', 'about 5 lakh').problem).toBe('Budget is not a number');
    expect(read('', '9000066677', 'GK Traders').problem).toBeNull();
  });
});
