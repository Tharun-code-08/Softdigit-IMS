import { hashHrCode, hrCodeQrText, indianMobile, newHrCode, sameHash, worksWithNumber } from './staff-login';

describe('staff login rules', () => {
  it('reads an Indian mobile number however it was typed', () => {
    for (const typed of ['9876543210', '098765 43210', '+91 98765-43210', '919876543210']) expect(indianMobile(typed)).toBe('+919876543210');
    for (const typed of [null, undefined, '', '12345', '1234567890', '+14155550100']) expect(indianMobile(typed)).toBeNull();
  });

  it("keeps HR's code only as a keyed hash of its own row", () => {
    const hash = hashHrCode('secret', 'row-1', '123456');
    expect(sameHash(hash, hashHrCode('secret', 'row-1', '123456'))).toBe(true);
    for (const other of [hashHrCode('secret', 'row-2', '123456'), hashHrCode('other', 'row-1', '123456'), hashHrCode('secret', 'row-1', '123457'), '']) {
      expect(sameHash(hash, other)).toBe(false);
    }
    expect(newHrCode()).toMatch(/^\d{6}$/);
  });

  it('names the code in the QR code as the phone app expects it', () => {
    expect(hrCodeQrText('042917')).toBe('softdigit-hr-code:042917');
  });

  it('an employee who left, or has another number now, does not work with the invitation', () => {
    const employee = { isActive: true, status: 'ACTIVE' as const, phone: '98765 43210' };
    expect(worksWithNumber(employee, '+919876543210')).toBe(true);
    expect(worksWithNumber({ ...employee, status: 'ON_NOTICE' }, '+919876543210')).toBe(true);
    expect(worksWithNumber({ ...employee, status: 'EXITED' }, '+919876543210')).toBe(false);
    expect(worksWithNumber({ ...employee, isActive: false }, '+919876543210')).toBe(false);
    expect(worksWithNumber({ ...employee, phone: '9876543211' }, '+919876543210')).toBe(false);
  });
});
