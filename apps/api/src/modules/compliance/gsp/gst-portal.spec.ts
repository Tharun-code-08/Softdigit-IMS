import { BadRequestException } from '@nestjs/common';
import { einvoiceReadiness } from './gst-portal.service';
import { GspProviderRegistry, mockProviderAllowed } from './gsp-providers';
import { AdaequareProvider } from './adaequare.provider';
import { MastersIndiaProvider } from './masters-india.provider';
import { MockGstPortalProvider } from './mock-gst-portal.provider';

const ready = {
  isActive: true,
  registrationType: 'REGULAR',
  legalName: 'Welsolved Retail Pvt Ltd',
  address: '12 MG Road',
  location: 'Bengaluru',
  pincode: '560001',
  gspVerifiedAt: new Date(),
};

describe('einvoiceReadiness', () => {
  it('is ready with verified credentials and the seller details an e-invoice prints', () => {
    expect(einvoiceReadiness(ready)).toEqual([]);
  });

  it('lists what is missing', () => {
    expect(einvoiceReadiness({ ...ready, isActive: false, registrationType: 'COMPOSITION', legalName: ' ', address: null, location: null, pincode: '56001', gspVerifiedAt: null })).toEqual([
      'The registration is inactive.',
      'A composition taxpayer issues bills of supply, which get no e-invoice.',
      'Add the legal name, as registered for GST.',
      'Add the address.',
      'Add the city.',
      'Add the PIN code.',
      'Save the GST portal credentials and verify them.',
    ]);
  });
});

describe('GST portal providers', () => {
  it('offers the mock provider outside production, and in production only when GSP_ALLOW_MOCK is set', () => {
    expect(mockProviderAllowed({ NODE_ENV: 'development' })).toBe(true);
    expect(mockProviderAllowed({ NODE_ENV: 'test' })).toBe(true);
    expect(mockProviderAllowed({ NODE_ENV: 'production' })).toBe(false);
    expect(mockProviderAllowed({ NODE_ENV: 'production', GSP_ALLOW_MOCK: 'true' })).toBe(true);
    expect(mockProviderAllowed({ NODE_ENV: 'production', GSP_ALLOW_MOCK: 'false' })).toBe(false);
  });

  it('finds a provider by its key and refuses one not on offer', () => {
    const adaequare = new AdaequareProvider();
    adaequare.appId = '';
    adaequare.appSecret = '';
    const registry = new GspProviderRegistry(new MockGstPortalProvider(), new MastersIndiaProvider(), adaequare);
    expect(registry.available()).toEqual([
      { name: 'MOCK', label: 'Mock portal (test IRNs, not valid for GST)', testOnly: true },
      { name: 'MASTERS_INDIA', label: 'Masters India', testOnly: false },
    ]);
    expect(registry.isTestOnly('MASTERS_INDIA')).toBe(false);
    // What a screen may offer for e-way bills.
    expect(registry.ewayAbilities('MOCK')).toEqual(['generate', 'cancel', 'vehicle', 'extend', 'transporter']);
    expect(registry.ewayAbilities('MASTERS_INDIA')).toEqual(['generate', 'cancel']);
    expect(registry.ewayAbilities('ADAEQUARE')).toEqual([]);
    expect(registry.ewayAbilities(null)).toEqual([]);
    expect(registry.get('MOCK').name).toBe('MOCK');
    expect(registry.isTestOnly('MOCK')).toBe(true);
    expect(() => registry.get('NIC')).toThrow(BadRequestException);
    expect(() => registry.get(null)).toThrow('No GST portal provider is set for this GSTIN');
    // Adaequare needs SoftDigit's app ID and secret before it is offered.
    expect(() => registry.get('ADAEQUARE')).toThrow(BadRequestException);
    adaequare.appId = 'app';
    adaequare.appSecret = 'secret';
    expect(registry.available().map((p) => p.name)).toEqual(['MOCK', 'ADAEQUARE', 'MASTERS_INDIA']);
    expect(registry.get('ADAEQUARE').name).toBe('ADAEQUARE');
    expect(registry.isTestOnly('ADAEQUARE')).toBe(false);
  });
});
