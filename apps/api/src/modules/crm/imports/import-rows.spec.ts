import { guessColumns, headingRow, readRow } from './import-rows';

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
  it('says what is wrong', () => {
    expect(read('Prakash', '90000 1').problem).toBe('Phone number is not a mobile number');
    expect(read('', '9000066677').problem).toBe('Name is missing');
    expect(read('Asha').problem).toBe('Phone and email are missing');
    expect(read('Asha', '9000044455', '', '', 'about 5 lakh').problem).toBe('Budget is not a number');
    expect(read('', '9000066677', 'GK Traders').problem).toBeNull();
  });
});
