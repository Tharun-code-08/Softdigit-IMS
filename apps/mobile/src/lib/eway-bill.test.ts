import { describe, expect, it } from 'vitest';
import { canCancelOnPortal, emptyTransport, portalNumberProblem, transportBody, vehicleChangeBody } from './eway-bill';

describe('e-way bill transport', () => {
  it('sends only what was typed, with the vehicle cleaned up', () => {
    expect(transportBody(emptyTransport)).toEqual({ body: { transportMode: 'ROAD' }, problem: null });
    expect(transportBody({ vehicleNumber: 'ka 01-ab 1234', distanceKm: '120', transporterName: ' Fast Movers ', transporterGstin: '33abcde1234f1z5' }).body).toEqual({
      transportMode: 'ROAD',
      vehicleNumber: 'KA01AB1234',
      distanceKm: 120,
      transporterName: 'Fast Movers',
      transporterGstin: '33ABCDE1234F1Z5',
    });
  });

  it('names what to fix', () => {
    expect(transportBody({ ...emptyTransport, vehicleNumber: 'ABC' }).problem).toMatch(/doesn’t look right/);
    expect(transportBody({ ...emptyTransport, distanceKm: '12.5' }).problem).toMatch(/whole kilometres/);
    expect(transportBody({ ...emptyTransport, distanceKm: '5000' }).problem).toMatch(/1 to 4000/);
    expect(transportBody({ ...emptyTransport, distanceKm: '0' }).problem).toMatch(/1 to 4000/);
    expect(transportBody({ ...emptyTransport, transporterGstin: '123' }).problem).toMatch(/15 characters/);
  });

  it('checks a hand-typed portal number', () => {
    expect(portalNumberProblem('3310 0987 6543')).toBeNull();
    expect(portalNumberProblem('12345')).toMatch(/12 digits/);
  });
});

describe('vehicle change and cancel on the portal', () => {
  const form = { vehicleNumber: 'tn01ab1234', fromPlace: 'Chennai', fromStateCode: '33', reason: 'BREAKDOWN' as const, remark: 'Engine trouble' };
  it('needs the vehicle, where the goods are, and why', () => {
    expect(vehicleChangeBody(form).body).toEqual({ vehicleNumber: 'TN01AB1234', fromPlace: 'Chennai', fromStateCode: '33', reason: 'BREAKDOWN', remark: 'Engine trouble', transportMode: 'ROAD' });
    expect(vehicleChangeBody({ ...form, vehicleNumber: '' }).problem).toMatch(/new vehicle/);
    expect(vehicleChangeBody({ ...form, fromStateCode: 'TN' }).problem).toMatch(/2-digit/);
    expect(vehicleChangeBody({ ...form, remark: ' ' }).problem).toMatch(/why/);
  });

  it('offers cancelling on the portal only within 24 hours', () => {
    const now = Date.parse('2026-12-01T12:00:00Z');
    expect(canCancelOnPortal('2026-12-01T00:00:00Z', now)).toBe(true);
    expect(canCancelOnPortal('2026-11-30T11:00:00Z', now)).toBe(false);
    expect(canCancelOnPortal(null, now)).toBe(false);
  });
});
