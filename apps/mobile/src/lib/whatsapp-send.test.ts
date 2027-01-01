import { describe, expect, it } from 'vitest';
import {
  afterSending,
  latestTime,
  mobileProblem,
  onItsWay,
  panelHidden,
  reasonOf,
  sendLabel,
  statusWords,
  takesMobile,
  ticksExpected,
  type WhatsAppRow,
} from './whatsapp-send';

const row = (patch: Partial<WhatsAppRow> = {}): WhatsAppRow => ({
  id: '1',
  recipient: '+919876543210',
  status: 'SENT',
  trigger: 'MANUAL',
  lastError: null,
  sentAt: '2027-01-01T10:00:00Z',
  deliveredAt: null,
  readAt: null,
  createdAt: '2027-01-01T09:59:00Z',
  ...patch,
});

describe('a document on WhatsApp', () => {
  it('is hidden only when it cannot be sent and never was', () => {
    expect(panelHidden(undefined)).toBe(true);
    expect(panelHidden({ available: false, history: [] })).toBe(true);
    expect(panelHidden({ available: false, history: [row()] })).toBe(false);
    expect(panelHidden({ available: true, history: [] })).toBe(false);
  });

  it('waits while one is on its way, and looks again for ticks', () => {
    expect(onItsWay([row({ status: 'QUEUED' })])).toBe(true);
    expect(onItsWay([row()])).toBe(false);
    const after = (minutes: number) => Date.parse('2027-01-01T10:00:00Z') + minutes * 60_000;
    expect(ticksExpected([row()], after(1))).toBe(true);
    expect(ticksExpected([row({ status: 'READ' })], after(1))).toBe(false);
  });

  it('does not look for ever for the tick of a phone that is off', () => {
    const at = (time: string) => Date.parse(`2027-01-01T${time}:00Z`);
    expect([ticksExpected([row()], at('10:04')), ticksExpected([row()], at('10:06'))]).toEqual([true, false]);
    // One that was sent later is looked for again, and one that has not left yet always.
    expect(ticksExpected([row(), row({ id: '2', sentAt: '2027-01-01T10:05:00Z' })], at('10:06'))).toBe(true);
    expect(ticksExpected([row({ status: 'QUEUED', sentAt: null })], at('11:00'))).toBe(true);
  });

  it('says send again only after a real send', () => {
    expect(sendLabel([])).toBe('Send on WhatsApp');
    expect(sendLabel([row({ status: 'SKIPPED' })])).toBe('Send on WhatsApp');
    expect(sendLabel([row({ status: 'FAILED' })])).toBe('Send again');
  });

  it('shows the latest step and the reason only when something is amiss', () => {
    expect(latestTime(row({ readAt: '2027-01-01T11:00:00Z' }))).toBe('2027-01-01T11:00:00Z');
    expect(latestTime(row({ sentAt: null }))).toBe('2027-01-01T09:59:00Z');
    expect(reasonOf(row({ lastError: 'old' }))).toBeNull();
    expect(reasonOf(row({ status: 'FAILED', lastError: 'No such number' }))).toBe('No such number');
    expect(statusWords('DELIVERED')).toBe('Delivered');
    expect(statusWords('SOMETHING')).toBe('Not known');
  });

  it('says that a send was left out, and else which one is on its way', () => {
    expect(afterSending(row({ id: 'w1', status: 'QUEUED' }))).toEqual({ text: 'Sending on WhatsApp', isProblem: false, sent: 'w1' });
    expect(afterSending(row({ status: 'SKIPPED', lastError: 'The customer said no' }))).toEqual({ text: 'The customer said no', isProblem: true });
    expect(afterSending(row({ status: 'SKIPPED' })).text).toBe('Not sent');
    expect(afterSending(null)).toMatchObject({ isProblem: false, sent: undefined });
  });

  it('takes a typed number only for a walk-in buyer’s bill', () => {
    expect(takesMobile('pos-bill', true)).toBe(true);
    expect(takesMobile('invoice', false)).toBe(false);
    expect(takesMobile('sales-quotation', true)).toBe(false);
    expect(mobileProblem('', '9876543210')).toBeNull();
    expect(mobileProblem('', null)).toMatch(/Enter/);
    expect(mobileProblem('98765 43210', null)).toBeNull();
    expect(mobileProblem('abc', null)).toMatch(/digits/);
  });
});
