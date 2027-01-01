import { describe, expect, it } from 'vitest';
import {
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
    expect(ticksExpected([row()])).toBe(true);
    expect(ticksExpected([row({ status: 'READ' })])).toBe(false);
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
