import { describe, expect, it } from 'vitest';
import { sellsToWalkIn, walkInProblem } from './walk-in';

describe('sellsToWalkIn', () => {
  const walkInTill = { defaultCustomer: { customerCode: 'WALK-IN' } };
  const namedTill = { defaultCustomer: { customerCode: 'C-0007' } };

  it('is a walk-in sale with no customer and no till default', () => {
    expect(sellsToWalkIn({ customer: null }, null)).toBe(true);
    expect(sellsToWalkIn({ customer: null }, { defaultCustomer: null })).toBe(true);
  });

  it("follows a till whose default is the walk-in customer, and not one whose default is someone else", () => {
    expect(sellsToWalkIn({ customer: null }, walkInTill)).toBe(true);
    expect(sellsToWalkIn({ customer: null }, namedTill)).toBe(false);
  });

  it('is walk-in when asked for on a till with another default, and never with a customer chosen', () => {
    expect(sellsToWalkIn({ customer: null, walkIn: true }, namedTill)).toBe(true);
    expect(sellsToWalkIn({ customer: { id: 'c1' }, walkIn: true }, null)).toBe(false);
  });
});

describe('walkInProblem', () => {
  it('asks for the name; the mobile number is optional', () => {
    expect(walkInProblem('', '')).toMatch(/name/);
    expect(walkInProblem('   ', '9876543210')).toMatch(/name/);
    expect(walkInProblem('Ravi', '')).toBeNull();
    expect(walkInProblem('Ravi', '+91 98765-43210')).toBeNull();
  });

  it('refuses a mobile number with letters or the wrong number of digits', () => {
    expect(walkInProblem('Ravi', '98765abc')).toMatch(/digits, spaces/);
    expect(walkInProblem('Ravi', '12345')).toMatch(/7 to 15/);
    expect(walkInProblem('Ravi', '1234567890123456')).toMatch(/7 to 15/);
  });
});
