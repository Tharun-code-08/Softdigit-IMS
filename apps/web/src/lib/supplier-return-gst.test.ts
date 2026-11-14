import { describe, expect, it } from 'vitest';
import { supplierReturnGstNote } from './supplier-return-gst';

describe('supplierReturnGstNote', () => {
  it('shows the value before GST and each GST part', () => {
    expect(supplierReturnGstNote({ taxableValue: '126', totalCgst: '3.15', totalSgst: '3.15', totalIgst: '0', totalCess: '0' })).toBe('Before GST ₹126.00 · CGST ₹3.15 · SGST ₹3.15');
  });

  it('says reverse-charge GST is not refunded by the supplier', () => {
    expect(supplierReturnGstNote({ taxableValue: 60, totalIgst: 10.8, reverseCharge: true })).toBe('Before GST ₹60.00; IGST ₹10.80 reversed under reverse charge (not refunded by the supplier)');
  });

  it('says nothing for a return without GST', () => {
    expect(supplierReturnGstNote({ taxableValue: '300', totalCgst: '0' })).toBeNull();
    expect(supplierReturnGstNote({ taxableValue: '0' })).toBeNull();
  });
});
