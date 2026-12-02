import { PosService } from './pos.service';

/** The seller block on the till's printed tax invoice. */
function service(shop: unknown, fallbackRegistration: unknown = null) {
  const prisma = {
    shop: { findUnique: jest.fn().mockResolvedValue(shop) },
    gstRegistration: { findFirst: jest.fn().mockResolvedValue(fallbackRegistration) },
  };
  const none = {} as never;
  const pos = new PosService(prisma as never, none, none, none, none, none, none, none, none, none, none);
  return { seller: (shopId: string) => (pos as unknown as { sellerDetails(id: string): Promise<unknown> }).sellerDetails(shopId), prisma };
}

const shop = {
  shopName: 'Bengaluru Branch',
  address: '12 MG Road, Bengaluru',
  taxId: null,
  companyId: 'c1',
  company: { companyName: 'HQ Co', address: 'HQ address' },
};

describe('PosService seller details', () => {
  it('uses the shop\'s GST registration, with the PAN taken from the GSTIN', async () => {
    const { seller } = service({
      ...shop,
      gstRegistration: { gstin: '29aajcc9783e1ze', legalName: 'HQ Co Private Limited', tradeName: null, address: 'Plot 4, Whitefield', location: 'Bengaluru', pincode: '560066' },
    });
    expect(await seller('s1')).toEqual({
      name: 'HQ Co Private Limited',
      tradeName: null,
      shopName: 'Bengaluru Branch',
      address: 'Plot 4, Whitefield, Bengaluru, 560066',
      gstin: '29AAJCC9783E1ZE',
      pan: 'AAJCC9783E',
    });
  });

  it('falls back to the company\'s default registration, then the company and shop', async () => {
    const withDefault = service({ ...shop, gstRegistration: null }, { gstin: '33AAJCC9783E1ZE', legalName: null, tradeName: null, address: null, location: null, pincode: null });
    expect(await withDefault.seller('s1')).toMatchObject({ name: 'HQ Co', address: '12 MG Road, Bengaluru', gstin: '33AAJCC9783E1ZE', pan: 'AAJCC9783E' });

    const unregistered = service({ ...shop, gstRegistration: null });
    expect(await unregistered.seller('s1')).toMatchObject({ name: 'HQ Co', gstin: null, pan: null });
  });
});
