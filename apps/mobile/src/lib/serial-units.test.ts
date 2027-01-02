import { describe, expect, it } from 'vitest';
import { isWarrantyOver, SERIAL_CHIPS, serialEvent, serialStatus, whereIs, withSerial } from './serial-units';

describe('a unit by its serial number', () => {
  it('is only the one with this very number, in capitals or not', () => {
    const units = [{ serial: 'IMEI-35' }, { serial: 'imei-3' }, { serial: 'X' }];
    expect(withSerial(units, ' IMEI-3 ')).toEqual([{ serial: 'imei-3' }]);
    // The server finds the name of a customer and the code of a product too.
    expect(withSerial(units, 'Anand')).toEqual([]);
  });

  it('is at the customer once it is sold, and else in its shop', () => {
    const shop = { id: 's1', shopName: 'Main' };
    const customer = { id: 'c1', customerName: 'Anand Stores' };
    expect([whereIs({ status: 'SOLD', customer, shop }), whereIs({ status: 'SOLD', customer: null, shop }), whereIs({ status: 'IN_STOCK', customer, shop })]).toEqual(['Sold to Anand Stores', 'Main', 'Main']);
  });

  it('has its warranty to the end of the last day', () => {
    expect(['2027-01-01', '2027-01-02', '2027-01-02T00:00:00.000Z', null].map((warrantyEnd) => isWarrantyOver({ warrantyEnd }, '2027-01-02'))).toEqual([true, false, false, false]);
  });

  it('says what a newer server knows in plain words', () => {
    expect([serialStatus('RETURNED').label, serialStatus('ON_LOAN').label, serialStatus('toString').label, serialEvent('FOUND_IN_COUNT'), serialEvent('LENT_OUT')]).toEqual(['Returned to supplier', 'On loan', 'Tostring', 'Found in a stock count', 'Lent out']);
    expect(SERIAL_CHIPS.map(({ value }) => value)).toEqual(['', 'IN_STOCK', 'SOLD', 'RETURNED', 'SCRAPPED', 'ISSUED']);
  });
});
