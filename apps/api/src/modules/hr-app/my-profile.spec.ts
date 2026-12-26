import { profileOf } from './my-profile';

const ROW = {
  employeeCode: 'EMP-00011', name: 'Priya Raman', designation: 'Cashier', joiningDate: new Date('2024-06-03T00:00:00.000Z'),
  phone: '98400 01234', email: 'priya@example.com', address: '7, 2nd Street, Chennai',
  shop: { shopName: 'Main shop' }, department: { name: 'Sales' }, reportsTo: { name: 'Karthik S' }, user: { phoneE164: '+919840005678' },
  secrets: [{ kind: 'PAN' as const, hint: '234F' }, { kind: 'BANK_ACCOUNT' as const, hint: '9036' }],
};

describe('the own record in the HR app', () => {
  it('says the work as it is, and hides what is on file for contact, tax and pay', () => {
    expect(profileOf(ROW)).toEqual({
      code: 'EMP-00011', name: 'Priya Raman', designation: 'Cashier', shop: 'Main shop', department: 'Sales', manager: 'Karthik S', joiningDate: '2024-06-03',
      mobile: '+91 ••••• •5678', email: 'pr•••@example.com', address: '7, 2nd Street, Chennai', pan: '•••• 234F', bankAccount: '•••• 9036',
    });
  });

  it('shows the number of HR until the login has a proven one', () => {
    const mobile = (phone: string | null, user: { phoneE164: string | null } | null = { phoneE164: null }) => profileOf({ ...ROW, phone, user }).mobile;
    expect(mobile('98400 01234')).toBe('+91 ••••• •1234');
    expect(mobile('98400 01234', null)).toBe('+91 ••••• •1234');
    // No Indian mobile number: only its end.
    expect(mobile('044-2345 6789')).toBe('•••• 6789');
    expect(mobile('n/a')).toBeNull();
    expect(mobile(null)).toBeNull();
  });

  it('shows no letter of an email name that is as short as what would be shown', () => {
    const shown = (email: string) => profileOf({ ...ROW, email }).email;
    expect(['priya@example.com', 'abc@example.com', 'hr@example.com', 'a@example.com', 'no address'].map(shown)).toEqual(['pr•••@example.com', 'ab•••@example.com', '•••@example.com', '•••@example.com', '•••']);
  });

  it('leaves out what HR has not entered', () => {
    expect(profileOf({ ...ROW, designation: ' ', joiningDate: null, phone: null, email: '', address: '  ', shop: null, department: null, reportsTo: null, user: null, secrets: [] })).toEqual({
      code: 'EMP-00011', name: 'Priya Raman', designation: null, shop: null, department: null, manager: null, joiningDate: null,
      mobile: null, email: null, address: null, pan: null, bankAccount: null,
    });
  });
});
