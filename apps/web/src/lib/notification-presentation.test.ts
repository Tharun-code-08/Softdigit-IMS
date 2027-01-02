import { describe, expect, it } from 'vitest';
import { Banknote, Bell, ClipboardCheck, Sparkles, Users } from '@/components/ui/icons';
import { notificationVisual } from './notification-presentation';

describe('the picture of a notification', () => {
  it.each(['HR_BANK_CHANGED', 'HR_PAY_CHANGED'])('is money for changed pay and bank details: %s', (type) => {
    expect(notificationVisual(type, 'HIGH').Icon).toBe(Banknote);
  });

  it('is people for staff who join or leave, and a checked list for what waits in HR', () => {
    expect(notificationVisual('HR_STAFF_CHANGED', 'NORMAL').Icon).toBe(Users);
    expect(notificationVisual('HR_WAITING', 'NORMAL').Icon).toBe(ClipboardCheck);
  });

  it.each(['ASSISTANT_PAPER_READ', 'ASSISTANT_DRAFT_WAITING'])('is sparkles for what Ask AI tells: %s', (type) => {
    expect(notificationVisual(type, 'NORMAL').Icon).toBe(Sparkles);
  });

  it('is the bell for a kind without its own', () => {
    expect(notificationVisual('SUPPORT_REPLY', 'NORMAL').Icon).toBe(Bell);
  });
});
