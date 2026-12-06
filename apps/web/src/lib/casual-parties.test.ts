import { describe, expect, it } from 'vitest';
import { invoiceBuyerName, isOneTimeSupplier, isWalkInCustomer, oneTimeSupplierProblem, phoneProblem, supplierDisplayName, walkInProblem } from './casual-parties';

describe('casual parties', () => {
  it('asks a walk-in buyer for a name; the mobile number is optional but checked', () => {
    expect(walkInProblem('Ravi', '')).toBeNull();
    expect(walkInProblem('Ravi', '+91 98765-43210')).toBeNull();
    expect(walkInProblem('  ', '9876543210')).toBe("Enter the walk-in customer's name");
    expect(walkInProblem('Ravi', '98765abc')).toMatch(/digits, spaces/);
    expect(walkInProblem('x'.repeat(121), '')).toMatch(/too long/);
  });

  it('asks a one-time supplier for a name and mobile number; the email is optional but checked', () => {
    expect(oneTimeSupplierProblem({ name: 'Ravi Traders', phone: '9876543210' })).toBeNull();
    expect(oneTimeSupplierProblem({ name: 'Ravi Traders', phone: '' })).toBe("Enter the one-time supplier's mobile number");
    expect(oneTimeSupplierProblem({ name: 'Ravi Traders', phone: '9876543210', email: 'ravi@' })).toMatch(/valid email/);
    expect(oneTimeSupplierProblem({ name: 'Ravi Traders', phone: '9876543210', email: 'ravi@example.com' })).toBeNull();
  });

  it('checks a number for 7 to 15 digits, brackets allowed', () => {
    expect(phoneProblem('(044) 2345 6789', 'mobile')).toBeNull();
    expect(phoneProblem('12345', 'mobile')).toMatch(/7 to 15 digits/);
  });

  it('knows the shared records and how the parties show', () => {
    expect(isWalkInCustomer({ customerCode: 'WALK-IN' })).toBe(true);
    expect(isOneTimeSupplier({ supplierCode: 'ONE-TIME' })).toBe(true);
    expect(isOneTimeSupplier({ supplierCode: 'SUP-1' })).toBe(false);
    expect(invoiceBuyerName({ walkInName: 'Ravi', customer: { customerName: 'Walk-in customer' } })).toBe('Ravi');
    expect(invoiceBuyerName({ walkInName: null, customer: { customerName: 'Acme' } })).toBe('Acme');
    expect(supplierDisplayName('One Time Supplier', { oneTimeSupplierName: 'Ravi Traders' })).toBe('Ravi Traders (one-time)');
    expect(supplierDisplayName('Acme', null)).toBe('Acme');
  });
});
