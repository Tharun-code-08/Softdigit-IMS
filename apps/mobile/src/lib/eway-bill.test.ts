import { describe, expect, it } from 'vitest';
import { restoredValues } from '@/lib/kit/form-values';
import { heldForm } from '@/lib/kit/kept-form';
import { marksAfter } from '@/lib/kit/marks';
import {
  canCancelOnPortal, deliveryEwayIsOver, emptyTransport, ewayParty, ewayRequest, ewayRoute, ewayTitle, fixBody, fixProblems, hsnField, invoiceEwayIsOver, isEmptyTransport, isPastValidity, keptTransport, missingForNumber, portalCan, portalNumberProblem, sameTransport, transportBody, transportChange, transportOf, transportProblems,
  validUptoValue, vehicleChangeBody, vehicleChangeProblems, type KeptEwayBill,
} from './eway-bill';

describe('e-way bill transport', () => {
  it('sends only what was typed, with the vehicle cleaned up', () => {
    expect(transportBody(emptyTransport)).toEqual({ transportMode: 'ROAD' });
    expect(transportBody({ vehicleNumber: 'ka 01-ab 1234', distanceKm: '120', transporterName: ' Fast Movers ', transporterGstin: '33abcde1234f1z5' })).toEqual({
      transportMode: 'ROAD', vehicleNumber: 'KA01AB1234', distanceKm: 120, transporterName: 'Fast Movers', transporterGstin: '33ABCDE1234F1Z5',
    });
    expect([isEmptyTransport(emptyTransport), isEmptyTransport({ ...emptyTransport, distanceKm: '1' })]).toEqual([true, false]);
  });

  it('marks what is wrong, all of it at once', () => {
    expect(transportProblems(emptyTransport)).toEqual({});
    const wrong = transportProblems({ ...emptyTransport, vehicleNumber: 'ABC', distanceKm: '12.5', transporterGstin: '123' });
    expect(wrong).toEqual({ vehicleNumber: expect.stringMatching(/doesn’t look right/), distanceKm: expect.stringMatching(/whole kilometres/), transporterGstin: expect.stringMatching(/15 characters/) });
    for (const distanceKm of ['5000', '0', '-3']) expect(transportProblems({ ...emptyTransport, distanceKm }).distanceKm).toMatch(/1 to 4000/);
  });

  it('does not refuse the number a draft already holds, only one typed over it', () => {
    const form = { ...emptyTransport, vehicleNumber: '22 BH 1234 AA' };
    expect(transportProblems(form, '22BH1234AA')).toEqual({});
    expect(transportProblems({ ...form, vehicleNumber: '22BH1234AB' }, '22BH1234AA').vehicleNumber).toMatch(/doesn’t look right/);
    expect(transportProblems(form).vehicleNumber).toMatch(/doesn’t look right/);
  });

  it('changes only what is another value, and empties what was taken out', () => {
    expect(transportOf({ vehicleNumber: 'KA01AB1234', distanceKm: 40, transporterName: null, transporterGstin: null })).toEqual({ ...emptyTransport, vehicleNumber: 'KA01AB1234', distanceKm: '40' });
    expect(transportOf({ distanceKm: 0 })).toEqual(emptyTransport);
    expect(transportChange({ vehicleNumber: 'ka 02 c 99', distanceKm: '75' })).toEqual({ vehicleNumber: 'KA02C99', distanceKm: 75 });
    expect(transportChange({ vehicleNumber: '', distanceKm: '', transporterGstin: ' ' })).toEqual({ vehicleNumber: '', distanceKm: 0, transporterGstin: '' });
    expect([sameTransport.vehicleNumber('ka01 ab-1234', 'KA01AB1234'), sameTransport.transporterName('Fast ', 'Fast'), sameTransport.distanceKm('40', '41')]).toEqual([true, true, false]);
  });

  it('is not made here for what the phone cannot ask about', () => {
    const over = (invoiceType?: string | null, status = 'ISSUED') => invoiceEwayIsOver({ invoiceNumber: 'INV-1', status, invoiceType });
    expect([over('EXPORT_WITH_TAX'), over('EXPORT_UNDER_LUT'), over('SEZ_UNDER_LUT')]).toEqual([expect.stringMatching(/port of export/), expect.stringMatching(/port of export/), expect.stringMatching(/SEZ/)]);
    expect([over('REGULAR'), over('SEZ_WITH_TAX'), over('DEEMED_EXPORT'), over(null), over()]).toEqual([null, null, null, null, null]);
    expect(over('REGULAR', 'VOID')).toBe('INV-1 is void, so no e-way bill is made from it.');
  });

  it('brings back a save that an older version of the app kept, and sends it again as it was', () => {
    const shown = { ...emptyTransport, distanceKm: '40' };
    const held = heldForm<KeptEwayBill>({ from: { invoiceId: 'i1' }, body: { transportMode: 'ROAD', distanceKm: 40 }, shown });
    expect(held.shown).toBeNull();
    expect(restoredValues(emptyTransport, keptTransport(held.request))).toEqual(shown);
    expect(ewayRequest(held.request)).toEqual({ path: '/eway-bills/from-invoice', sent: { invoiceId: 'i1', transportMode: 'ROAD', distanceKm: 40 } });
    expect(ewayRequest({ from: { deliveryNoteId: 'd1' }, body: { transportMode: 'ROAD' }, shopId: 's1' })).toEqual({ path: '/eway-bills/from-delivery-note', sent: { deliveryNoteId: 'd1', transportMode: 'ROAD' } });
  });

  it('is made from a delivery once, until that one is cancelled', () => {
    const note = { dnNumber: 'DN-1', status: 'POSTED' };
    expect([deliveryEwayIsOver(note), deliveryEwayIsOver({ ...note, status: 'DRAFT', ewayBills: [{ status: 'CANCELLED' }] })]).toEqual([null, null]);
    expect(deliveryEwayIsOver({ ...note, ewayBills: [{ status: 'DRAFT' }] })).toMatch(/already has/);
    expect(deliveryEwayIsOver({ ...note, status: 'CANCELLED' })).toMatch(/is cancelled/);
  });

  it('is opened in its own shop, and goes by the number of the portal once it has one', () => {
    expect([ewayTitle({ status: 'DRAFT', ewayBillNumber: 'DRFT-X1' }), ewayTitle({ status: 'GENERATED', ewayBillNumber: '331009876543' })]).toEqual(['Draft e-way bill', '331009876543']);
    expect([ewayParty({ supplyType: 'OUTWARD', fromName: 'Our shop', toName: 'Anand' }), ewayParty({ supplyType: 'INWARD', fromName: 'Kumar', toName: 'Our shop' })]).toEqual(['Anand', 'Kumar']);
    expect([ewayRoute({ id: 'e1', shopId: 's1' }), ewayRoute({ id: 'e1' })]).toEqual(['/eway-bills/e1?shop=s1', '/eway-bills/e1']);
  });
});

describe('vehicle change and cancel on the portal', () => {
  const form = { vehicleNumber: 'tn01ab1234', fromPlace: ' Chennai ', fromStateCode: '33', reason: 'BREAKDOWN' as const, remark: 'Engine trouble' };

  it('needs the vehicle, where the goods are, and why', () => {
    expect(vehicleChangeProblems(form, 'KA01AB1234')).toEqual({});
    expect(vehicleChangeBody(form)).toEqual({ vehicleNumber: 'TN01AB1234', fromPlace: 'Chennai', fromStateCode: '33', reason: 'BREAKDOWN', remark: 'Engine trouble', transportMode: 'ROAD' });
    expect(Object.keys(vehicleChangeProblems({ ...form, vehicleNumber: '', fromPlace: ' ', fromStateCode: 'TN', remark: '' }, null))).toEqual(['vehicleNumber', 'fromPlace', 'fromStateCode', 'remark']);
  });

  it('is to another vehicle, or a refusal could not be told from a change', () => {
    expect(vehicleChangeProblems(form, 'TN01 AB1234').vehicleNumber).toMatch(/already/);
  });

  it('can be cancelled there only within 24 hours, and changed until it runs out', () => {
    const now = Date.parse('2026-12-01T12:00:00Z');
    expect([canCancelOnPortal('2026-12-01T00:00:00Z', now), canCancelOnPortal('2026-11-30T11:00:00Z', now), canCancelOnPortal(null, now)]).toEqual([true, false, false]);
    expect([isPastValidity('2026-12-01T11:59:00Z', now), isPastValidity('2026-12-02T00:00:00Z', now), isPastValidity(null, now)]).toEqual([true, false, false]);
  });

  it('offers only what the portal connection can do', () => {
    expect([portalCan({ enabled: true, abilities: ['generate'] }, 'generate'), portalCan({ enabled: true, abilities: ['generate'] }, 'vehicle')]).toEqual([true, false]);
    expect([portalCan({ enabled: false, abilities: ['generate'] }, 'generate'), portalCan(null, 'cancel')]).toEqual([false, false]);
  });
});

describe('recording the portal’s number', () => {
  const line = { productId: 'p1', productName: 'Rice', description: null, hsnCode: '', quantity: '10', unit: 'PCS', taxableAmount: '5000.00', gstRate: '5', cgst: '125', sgst: '125', igst: '0', cess: '0', total: '5250.00' };
  const bill = { transportMode: 'ROAD', vehicleNumber: null, distanceKm: null, fromGstin: '33ABCDE1234F1Z5', fromPincode: null, fromStateCode: '33', toPincode: '600001', toStateCode: '33', items: [{ ...line, hsnCode: '1001' }, line] };

  it('takes the 12 digits', () => {
    expect([portalNumberProblem('3310 0987 6543'), portalNumberProblem('12345')]).toEqual([null, expect.stringMatching(/12 digits/)]);
  });

  it('asks for the vehicle and distance first, then the rest', () => {
    expect(missingForNumber(bill)).toEqual(['vehicleNumber', 'distanceKm', 'fromPincode', 'hsn']);
    expect(missingForNumber({ ...bill, transportMode: 'RAIL', distanceKm: 10, fromPincode: '600001', items: [{ ...line, hsnCode: '1006' }] })).toEqual([]);
  });

  it('marks every gap that is not filled', () => {
    expect(Object.keys(fixProblems(bill, missingForNumber(bill), {}))).toEqual(['vehicleNumber', 'distanceKm', 'fromPincode', 'hsn-1']);
    expect(fixProblems(bill, ['hsn', 'fromPincode'], { 'hsn-1': '1', fromPincode: '123' })).toEqual({ 'hsn-1': expect.stringMatching(/4 to 8 digits/), fromPincode: expect.stringMatching(/6 digits/) });
    expect(fixProblems(bill, ['toStateCode', 'fromGstin'], { toStateCode: 'TN', fromGstin: '33abcde1234f1z5' })).toEqual({ toStateCode: expect.stringMatching(/2-digit/) });
  });

  it('takes the mark of a gap away once something else is typed there', () => {
    const marks = { 'fixes.hsn-0': 'Enter the HSN code', 'fixes.hsn-1': 'Enter the HSN code', 'fixes.distanceKm': 'Enter the distance' };
    expect(Object.keys(marksAfter(marks, 'fixes', {}, { [hsnField(1)]: '1006' }))).toEqual(['fixes.hsn-0', 'fixes.distanceKm']);
  });

  it('sends every line back with numbers as numbers and no ids', () => {
    const missing = missingForNumber(bill);
    const typed = { vehicleNumber: 'tn01 ab 1234', distanceKm: '40', fromPincode: '600002', 'hsn-1': '1006' };
    expect(fixProblems(bill, missing, typed)).toEqual({});
    const sent = { productId: 'p1', productName: 'Rice', quantity: 10, unit: 'PCS', taxableAmount: 5000, gstRate: 5, cgst: 125, sgst: 125, igst: 0, cess: 0, total: 5250 };
    expect(fixBody(bill, missing, typed)).toEqual({ vehicleNumber: 'TN01AB1234', distanceKm: 40, fromPincode: '600002', items: [{ ...sent, hsnCode: '1001' }, { ...sent, hsnCode: '1006' }] });
    expect(fixBody(bill, [], typed)).toBeNull();
  });

  it('records by hand whatever plate the portal took', () => {
    expect(fixProblems(bill, ['vehicleNumber'], { vehicleNumber: '22 BH 1234 AA' })).toEqual({});
    expect(fixBody(bill, ['vehicleNumber'], { vehicleNumber: '22 BH 1234 AA' })).toEqual({ vehicleNumber: '22BH1234AA' });
    expect(fixProblems(bill, ['vehicleNumber'], { vehicleNumber: 'TN/01' }).vehicleNumber).toMatch(/letters and digits/);
  });

  it('reads a validity date as the end of that day, India time', () => {
    expect([validUptoValue('', ''), validUptoValue('', '10:00')]).toEqual([undefined, undefined]);
    expect(validUptoValue('2027-01-03', '')).toBe('2027-01-03T23:59:00+05:30');
    expect(validUptoValue('2027-01-03', '09:30')).toBe('2027-01-03T09:30:00+05:30');
  });
});
