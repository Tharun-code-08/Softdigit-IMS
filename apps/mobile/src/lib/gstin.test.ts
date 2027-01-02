import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { addressFrom, gstinProblem, gstinStatus, isActiveGstin, lastSign, nameFrom, panFrom, toGstinDetails } from './gstin';

describe('a typed GSTIN', () => {
  it('has a last character that follows from the others', () => {
    for (const gstin of ['29ABCDE1234F1ZW', '27AAPFU0939F1ZV', '29AAACW1234K1Z9']) expect([gstin, lastSign(gstin)]).toEqual([gstin, gstin[14]]);
    // The server works it out in the same way.
    expect(readFileSync(path.resolve(__dirname, '../../../api/src/common/utils/gstin.ts'), 'utf8')).toContain('CHARSET[(36 - (sum % 36)) % 36]');
  });

  it('is marked when one character is wrong, however it is written', () => {
    expect([gstinProblem(''), gstinProblem(' 27aapfu0939f1zv ')]).toEqual([undefined, undefined]);
    expect(gstinProblem('27AAPFU0939F1Z')).toMatch(/15 characters/);
    expect(gstinProblem('27AAPFU0993F1ZV')).toMatch(/last character/);
  });

  it('is left alone when the record has it like that, and not when it is another one', () => {
    expect(gstinProblem('29abcde1234f1z5', '29ABCDE1234F1Z5')).toBeUndefined();
    expect(gstinProblem('29ABCDE1235F1Z5', '29ABCDE1234F1Z5')).toMatch(/last character/);
    // Also where it is no GSTIN at all, such as the tax number of another country.
    expect([gstinProblem('201234567K', '201234567k'), gstinProblem('29ABC', '29ABC ')]).toEqual([undefined, undefined]);
    expect(gstinProblem('29ABD', '29ABC')).toMatch(/15 characters/);
  });
});

describe('what the portal says', () => {
  const said = { gstin: '27AAPFU0939F1ZV', legalName: 'UTSAV FOODS LLP', tradeName: null, status: 'ACTIVE', constitution: 'Limited Liability Partnership', registrationType: 'Regular', address: '12 Link Road', city: null, stateCode: '27', pincode: '400001', cancelledOn: null, cached: true };

  it('fills in an address, and takes nothing away that it does not know', () => {
    const found = toGstinDetails(said);
    expect(found).toMatchObject({ kind: 'Limited Liability Partnership · Regular', state: 'Maharashtra', tradeName: '', city: '' });
    expect(addressFrom(found)).toEqual({ street: '12 Link Road', state: 'Maharashtra', postalCode: '400001' });
  });

  it('gives a name and a PAN only where none is typed', () => {
    const found = toGstinDetails(said);
    expect([nameFrom(found, ''), nameFrom({ ...found, tradeName: 'Utsav Sweets' }, ' '), nameFrom(found, 'Utsav')]).toEqual(['UTSAV FOODS LLP', 'Utsav Sweets', 'Utsav']);
    expect([panFrom(found, ''), panFrom(found, 'ABCDE1234F')]).toEqual(['AAPFU0939F', 'ABCDE1234F']);
  });

  it('is active only when it says so', () => {
    expect([isActiveGstin({ status: 'ACTIVE' }), isActiveGstin({ status: 'CANCELLED' }), isActiveGstin({ status: '' })]).toEqual([true, false, false]);
    expect([gstinStatus({ status: 'SUSPENDED' }).label, gstinStatus({ status: 'SOMETHING' }).label]).toEqual(['Suspended', 'Inactive']);
  });
});
