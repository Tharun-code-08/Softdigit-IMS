import { configPiiIssues } from './config-pii';

describe('configPiiIssues', () => {
  it.each([
    ['an email address', 'Ask priya.s@example.com', 'email address'],
    ['an Indian mobile number', 'Call 98765 43210', 'phone number'],
    ['an Indian mobile number with country code', '+91-9876543210', 'phone number'],
    ['an international number', 'Desk +44 20 7946 0958', 'phone number'],
    ['an Aadhaar number', '2345 6789 0124', 'Aadhaar number'],
    ['an Aadhaar number without spaces', '234567890124', 'Aadhaar number'],
    ['an individual PAN', 'Owner PAN ABCPE1234F', 'PAN'],
    ['a card number', '4111 1111 1111 1111', 'card number'],
    ['a card number with hyphens', '4111-1111-1111-1111', 'card number'],
  ])('flags %s', (_name, value, kind) => {
    expect(configPiiIssues(value, 'config.label')).toEqual([
      { path: 'config.label', message: expect.stringContaining(kind) },
    ]);
  });

  it.each([
    ['a plain label', 'Delivery slot'],
    ['a business PAN (company holder type)', 'ABCCE1234F'],
    ['a GSTIN', '27ABCPE1234F1Z5'],
    ['a 12-digit number that fails the Aadhaar checksum', '234567890120'],
    ['a 16-digit number that fails the card checksum', '4111111111111112'],
    ['a 10-digit number not starting 6-9', '1234567890'],
    ['a short number', 'Bin 42'],
    ['a regex pattern', '^[A-Z]{5}[0-9]{4}[A-Z]$'],
    ['an @ without a domain', 'Price @ cost'],
    ['a date', '2026-11-17'],
  ])('accepts %s', (_name, value) => {
    expect(configPiiIssues(value, 'config.label')).toEqual([]);
  });

  it('never echoes the matched value in the message', () => {
    const [issue] = configPiiIssues('priya.s@example.com', 'label');
    expect(issue.message).not.toContain('priya');
    expect(issue.message).not.toContain('example.com');
  });

  it('walks objects and arrays and reports each string at its own path', () => {
    const issues = configPiiIssues(
      {
        label: 'Orders',
        options: [
          { value: 'a', label: 'Ask priya.s@example.com' },
          { value: 'b', label: 'Fine' },
        ],
        defaultValue: { contact: '9876543210' },
        hiddenFields: ['notes'],
      },
      'customFields.products.grade',
    );
    expect(issues).toEqual([
      { path: 'customFields.products.grade.options.0.label', message: expect.stringContaining('email address') },
      { path: 'customFields.products.grade.defaultValue.contact', message: expect.stringContaining('phone number') },
    ]);
  });

  it('reports one issue per string even when it holds several kinds', () => {
    expect(configPiiIssues('priya.s@example.com / 9876543210', 'label')).toHaveLength(1);
  });

  it('ignores numbers, booleans and null', () => {
    expect(configPiiIssues({ a: 9876543210, b: true, c: null, d: undefined }, 'config')).toEqual([]);
  });

  it('refuses values nested too deeply to check, rather than skipping them', () => {
    let deep: unknown = 'priya.s@example.com';
    for (let i = 0; i < 100; i += 1) deep = { next: deep };
    expect(configPiiIssues(deep, 'config')).toEqual([
      { path: expect.stringMatching(/^config(\.next)+$/), message: expect.stringContaining('nested too deeply') },
    ]);
  });
});
