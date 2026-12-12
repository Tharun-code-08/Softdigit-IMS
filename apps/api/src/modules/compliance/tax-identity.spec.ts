import { ForbiddenException } from '@nestjs/common';
import type { RequestUser } from '../../common/types/request-user';
import { parseProfile } from '../onboarding/business-profile';
import { ComplianceService } from './compliance.service';
import { panOfGstin, taxIdentity, type TaxIdentityInput } from './tax-identity';

// B1.1: tax identity readiness for GST documents.

const GSTIN = '29ABCDE1234F1ZW';
const PAN = 'ABCDE1234F';
const base: TaxIdentityInput = {
  company: { name: 'Acme', address: '12 MG Road, Bengaluru' },
  pan: null,
  profile: { legalName: null, state: null, postalCode: null },
  registrations: [],
  shops: [{ name: 'Main', taxId: null }],
  ewayBillsOn: false,
};
const reg = (over: Partial<TaxIdentityInput['registrations'][number]> = {}) => ({
  gstin: GSTIN, legalName: 'Acme Retail Pvt Ltd', address: '12 MG Road', pincode: '560001', isActive: true, einvoiceEnabled: false, ewaybillEnabled: false, ...over,
});
const item = (r: ReturnType<typeof taxIdentity>, key: string) => r.items.find((i) => i.key === key)!;

describe('taxIdentity', () => {
  it('is complete with a registration that has everything', () => {
    const r = taxIdentity({ ...base, pan: PAN, registrations: [reg()] });
    expect(r.ready).toBe(true);
    expect(r.gstins).toEqual([GSTIN]);
    expect(r.applies).toBe(false);
  });

  it('lists what is missing on a registration', () => {
    const r = taxIdentity({ ...base, registrations: [reg({ legalName: null, pincode: '12' })] });
    expect(r.ready).toBe(false);
    expect(item(r, 'legal_name').detail).toContain(GSTIN);
    expect(item(r, 'address').ok).toBe(false);
    expect(item(r, 'pan')).toMatchObject({ ok: true, detail: expect.stringContaining('from the GSTIN') });
  });

  it('catches a PAN that does not match the GSTIN, and an invalid shop GSTIN', () => {
    const r = taxIdentity({ ...base, pan: 'ZZZZZ9999Z', registrations: [reg()], shops: [{ name: 'Annex', taxId: 'BADGSTIN' }] });
    expect(item(r, 'pan')).toMatchObject({ ok: false, detail: expect.stringContaining('does not match') });
    expect(item(r, 'gstin')).toMatchObject({ ok: false, detail: expect.stringContaining('Annex') });
  });

  it('without GST setup, uses the shop GSTIN and the onboarding legal name and state', () => {
    const missing = taxIdentity({ ...base, ewayBillsOn: true });
    expect(missing).toMatchObject({ applies: true, ready: false });
    expect(item(missing, 'gstin').ok).toBe(false);
    const filled = taxIdentity({ ...base, ewayBillsOn: true, shops: [{ name: 'Main', taxId: GSTIN }], profile: { legalName: 'Acme Retail Pvt Ltd', state: 'Karnataka', postalCode: '560001' } });
    expect(filled.ready).toBe(true);
  });

  it('applies when a registration uses e-invoicing or e-way bills through the portal', () => {
    expect(taxIdentity({ ...base, registrations: [reg({ einvoiceEnabled: true })] }).applies).toBe(true);
    expect(panOfGstin(GSTIN)).toBe(PAN);
  });
});

describe('ComplianceService.taxIdentity', () => {
  const user = { id: 'u1', companyId: 'co-1', shopId: null } as RequestUser;
  const prisma = {
    company: { findUnique: jest.fn().mockResolvedValue({ companyName: 'Acme', address: '12 MG Road' }) },
    accountingSettings: { findUnique: jest.fn().mockResolvedValue(null) },
    tenantOnboarding: { findUnique: jest.fn().mockResolvedValue({ businessProfile: { state: 'Karnataka', tax: { pan: PAN, legalName: 'Acme Retail Pvt Ltd' } } }) },
    gstRegistration: { findMany: jest.fn().mockResolvedValue([]) },
    shop: { findMany: jest.fn().mockResolvedValue([{ shopName: 'Main', taxId: GSTIN }]) },
  };

  it('gathers stored facts, reading GST registrations only when GST & TDS is on', async () => {
    const modules = { isEnabled: jest.fn(async (_c: string, _s: string | null, key: string) => key === 'eway-bills') };
    const r = await new ComplianceService(prisma as never, modules as never).taxIdentity(user);
    expect(r).toMatchObject({ applies: true, ready: true, einvoicingAvailable: false, booksAvailable: false });
    expect(prisma.gstRegistration.findMany).not.toHaveBeenCalled();
  });

  it('says where each fix is made: GST set-up with GST & TDS on, the books for the PAN once they exist', async () => {
    const on = (...keys: string[]) => ({ isEnabled: jest.fn(async (_c: string, _s: string | null, key: string) => keys.includes(key)) });
    const gstOnly = await new ComplianceService(prisma as never, on('compliance') as never).taxIdentity(user);
    expect(gstOnly).toMatchObject({ einvoicingAvailable: true, booksAvailable: false });
    expect(prisma.gstRegistration.findMany).toHaveBeenCalled();
    const both = await new ComplianceService(prisma as never, on('compliance', 'accounting') as never).taxIdentity(user);
    expect(both).toMatchObject({ einvoicingAvailable: true, booksAvailable: false });
    const books = { ...prisma, accountingSettings: { findUnique: jest.fn().mockResolvedValue({ pan: null }) } };
    await expect(new ComplianceService(books as never, on('compliance', 'accounting') as never).taxIdentity(user)).resolves.toMatchObject({ booksAvailable: true });
    // Books alone do not open the page.
    await expect(new ComplianceService(prisma as never, on('accounting') as never).taxIdentity(user)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('is refused when neither e-way bills nor GST & TDS is on', async () => {
    const modules = { isEnabled: jest.fn().mockResolvedValue(false) };
    await expect(new ComplianceService(prisma as never, modules as never).taxIdentity(user)).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('onboarding profile PAN', () => {
  const profile = (tax: Record<string, unknown>) => ({
    businessName: 'Acme', industry: 'Retail', businessType: 'Chain', country: 'India', state: 'Karnataka', currency: 'INR', timeZone: 'Asia/Kolkata', locale: 'en-IN',
    address: { line1: '12 MG Road', city: 'Bengaluru', postalCode: '560001' },
    contact: { name: 'A', email: 'a@acme.in', phone: '+91 98450 00000' },
    financialYearStartMonth: 4,
    tax: { regime: 'GST', pricesIncludeTax: false, defaultRate: 18, ...tax },
  });
  it('accepts a matching PAN and legal name, and rejects a bad or mismatched PAN', () => {
    expect(parseProfile(profile({ registrationNumber: GSTIN, pan: PAN.toLowerCase(), legalName: 'Acme Retail Pvt Ltd' })).ok).toBe(true);
    const bad = parseProfile(profile({ pan: 'NOTAPAN' }));
    expect(bad.ok).toBe(false);
    const mismatch = parseProfile(profile({ registrationNumber: GSTIN, pan: 'ZZZZZ9999Z' }));
    expect(mismatch.ok ? '' : mismatch.issues[0].message).toContain('does not match');
  });
});
