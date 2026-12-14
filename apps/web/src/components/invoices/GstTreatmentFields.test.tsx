import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { countryCodeFor, countryName } from '@/lib/gst-invoice-type';
import { GstTreatmentFields, regularTreatment, treatmentPayload, treatmentProblem, type GstTreatment } from './GstTreatmentFields';
import { changeField } from '@/test/choose';

function Harness({ onChange }: { onChange: (t: GstTreatment) => void }) {
  const [value, setValue] = useState(regularTreatment());
  return (
    <GstTreatmentFields
      value={value}
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
    />
  );
}

describe('GST treatment on an invoice (slice 9.3)', () => {
  it('asks an export for its country, port and shipping bill, and says what each treatment means', () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    expect(screen.queryByLabelText('Country of destination')).toBeNull();
    changeField(screen.getByLabelText('GST treatment'), { target: { value: 'EXPORT_UNDER_LUT' } });
    expect(screen.getByText(/without IGST, under the GSTIN's letter of undertaking/)).toBeInTheDocument();
    changeField(screen.getByLabelText('Country of destination'), { target: { value: 'AE' } });
    fireEvent.change(screen.getByLabelText('Port code'), { target: { value: 'inmaa1' } });
    fireEvent.change(screen.getByLabelText('Shipping bill number'), { target: { value: '12-345' } });
    expect(onChange).toHaveBeenLastCalledWith({ invoiceType: 'EXPORT_UNDER_LUT', exportCountry: 'AE', exportPortCode: 'INMAA1', shippingBillNumber: '12345', shippingBillDate: '' });
    changeField(screen.getByLabelText('GST treatment'), { target: { value: 'SEZ_WITH_TAX' } });
    expect(screen.queryByLabelText('Country of destination')).toBeNull();
  });

  it('sends only what the treatment needs, and says what is missing', () => {
    expect(treatmentPayload(regularTreatment())).toEqual({});
    expect(treatmentPayload({ ...regularTreatment(), invoiceType: 'DEEMED_EXPORT', exportCountry: 'AE' })).toEqual({ invoiceType: 'DEEMED_EXPORT' });
    expect(treatmentPayload({ invoiceType: 'EXPORT_WITH_TAX', exportCountry: 'US', exportPortCode: ' ', shippingBillNumber: '', shippingBillDate: '' })).toEqual({ invoiceType: 'EXPORT_WITH_TAX', exportCountry: 'US' });
    expect(treatmentProblem({ ...regularTreatment(), invoiceType: 'EXPORT_WITH_TAX' })).toBe('Choose the country the export goes to');
    expect(treatmentProblem({ invoiceType: 'EXPORT_WITH_TAX', exportCountry: 'US', exportPortCode: '', shippingBillNumber: '1234567', shippingBillDate: '' })).toMatch(/number and date together/);
    expect(treatmentProblem(regularTreatment())).toBeNull();
  });

  it("names countries, and reads a customer's country as a code", () => {
    expect(countryName('AE')).toBe('United Arab Emirates');
    expect(countryCodeFor('United Arab Emirates')).toBe('AE');
    expect(countryCodeFor('us')).toBe('US');
    expect(countryCodeFor('India')).toBe('');
    expect(countryCodeFor('Narnia')).toBe('');
  });
});
