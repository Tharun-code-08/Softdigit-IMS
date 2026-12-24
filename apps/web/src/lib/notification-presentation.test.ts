import { describe, expect, it } from 'vitest';
import { Banknote, Bell } from '@/components/ui/icons';
import { notificationVisual } from './notification-presentation';

describe('the picture of a notification', () => {
  it.each(['HR_BANK_CHANGED', 'HR_PAY_CHANGED'])('is money for changed pay and bank details: %s', (type) => {
    expect(notificationVisual(type, 'HIGH').Icon).toBe(Banknote);
  });

  it('is the bell for a kind without its own', () => {
    expect(notificationVisual('SUPPORT_REPLY', 'NORMAL').Icon).toBe(Bell);
  });
});
