import { describe, expect, it } from 'vitest';
import {
  canCancelOnPortal,
  emptyTransport,
  fixBody,
  missingForNumber,
  portalCan,
  portalNumberProblem,
  refusalReasons,
  transportBody,
  validUptoValue,
  vehicleChangeBody,
} from './eway-bill';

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

  it('does not refuse the number a draft already holds, only one typed over it', () => {
    const form = { ...emptyTransport, vehicleNumber: '22 BH 1234 AA', distanceKm: '40' };
    expect(transportBody(form, '22BH1234AA').body).toEqual({ transportMode: 'ROAD', vehicleNumber: '22BH1234AA', distanceKm: 40 });
    expect(transportBody({ ...form, vehicleNumber: '22BH1234AB' }, '22BH1234AA').problem).toMatch(/doesn’t look right/);
    expect(transportBody(form).problem).toMatch(/doesn’t look right/);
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

describe('recording the portal’s number', () => {
  const line = { productId: 'p1', productName: 'Rice', description: null, hsnCode: '', quantity: '10', unit: 'PCS', taxableAmount: '5000.00', gstRate: '5', cgst: '125', sgst: '125', igst: '0', cess: '0', total: '5250.00' };
  const bill = { transportMode: 'ROAD', vehicleNumber: null, distanceKm: null, fromGstin: '33ABCDE1234F1Z5', fromPincode: null, fromStateCode: '33', toPincode: '600001', toStateCode: '33', items: [line] };

  it('asks for the vehicle and distance first, then the rest', () => {
    expect(missingForNumber(bill)).toEqual(['vehicleNumber', 'distanceKm', 'fromPincode', 'hsn']);
    expect(missingForNumber({ ...bill, transportMode: 'RAIL', distanceKm: 10, fromPincode: '600001', items: [{ ...line, hsnCode: '1006' }] })).toEqual([]);
  });

  it('sends every line back with numbers as numbers and no ids', () => {
    const missing = missingForNumber(bill);
    expect(fixBody(bill, missing, {}).problem).toMatch(/vehicle number/);
    const done = fixBody(bill, missing, { vehicleNumber: 'tn01 ab 1234', distanceKm: '40', fromPincode: '600002', hsn: { 0: '1006' } });
    expect(done.body).toEqual({
      vehicleNumber: 'TN01AB1234',
      distanceKm: 40,
      fromPincode: '600002',
      items: [{ productId: 'p1', productName: 'Rice', hsnCode: '1006', quantity: 10, unit: 'PCS', taxableAmount: 5000, gstRate: 5, cgst: 125, sgst: 125, igst: 0, cess: 0, total: 5250 }],
    });
    expect(fixBody(bill, ['hsn'], { hsn: { 0: '1' } }).problem).toMatch(/HSN code of Rice/);
    expect(fixBody(bill, ['fromPincode'], { fromPincode: '123' }).problem).toMatch(/6 digits/);
  });

  it('records by hand whatever plate the portal took', () => {
    expect(fixBody(bill, ['vehicleNumber'], { vehicleNumber: '22 BH 1234 AA' }).body).toEqual({ vehicleNumber: '22BH1234AA' });
    expect(fixBody(bill, ['vehicleNumber'], { vehicleNumber: 'TN/01' }).problem).toMatch(/letters and digits/);
    expect(fixBody(bill, ['vehicleNumber'], {}).problem).toMatch(/still needed/);
  });

  it('reads a validity date as the end of that day, India time', () => {
    expect(validUptoValue('', '').value).toBeUndefined();
    expect(validUptoValue('2027-01-03', '').value).toBe('2027-01-03T23:59:00+05:30');
    expect(validUptoValue('2027-01-03', '9:30').value).toBe('2027-01-03T09:30:00+05:30');
    expect(validUptoValue('', '10:00').problem).toMatch(/date/);
    expect(validUptoValue('2027-01-03', '25:00').problem).toMatch(/18:30/);
  });

  it('offers only what the portal connection can do, and lists the server’s reasons', () => {
    expect(portalCan({ enabled: true, abilities: ['generate'] }, 'generate')).toBe(true);
    expect(portalCan({ enabled: true, abilities: ['generate'] }, 'vehicle')).toBe(false);
    expect(portalCan({ enabled: false, abilities: ['generate'] }, 'generate')).toBe(false);
    expect(portalCan(null, 'cancel')).toBe(false);
    expect(refusalReasons({ response: { data: { success: false, error: { details: ['HSN code missing on 1 item(s)'] } } } })).toEqual(['HSN code missing on 1 item(s)']);
    expect(refusalReasons(new Error('no'))).toEqual([]);
  });
});
