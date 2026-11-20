import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import { dispatchFromShop, EwayBillsService } from './eway-bills.service';

// Go-live gate 2: GET /eway-bills/dispatch-from prefills the hand-made form's sender.

const registered = {
  id: 's1',
  shopName: 'MG Road store',
  taxId: null,
  address: '12 MG Road',
  gstRegistration: { gstin: '29ABCDE1234F1Z5', stateCode: '29', legalName: 'Demo Traders Pvt Ltd', address: 'Regd office', location: 'Bengaluru', pincode: '560001' },
};

describe('dispatchFromShop', () => {
  it("takes the shop's GST registration", () => {
    expect(dispatchFromShop(registered)).toEqual({
      fromGstin: '29ABCDE1234F1Z5',
      fromStateCode: '29',
      fromName: 'Demo Traders Pvt Ltd',
      fromAddress1: '12 MG Road',
      fromPlace: 'Bengaluru',
      fromPincode: '560001',
    });
  });

  it("falls back to the shop's own GSTIN and name without a registration", () => {
    expect(dispatchFromShop({ shopName: 'Kiosk', taxId: '27XYZAB5678G2Z1', address: null, gstRegistration: null })).toEqual({
      fromGstin: '27XYZAB5678G2Z1',
      fromStateCode: '27',
      fromName: 'Kiosk',
      fromAddress1: null,
      fromPlace: null,
      fromPincode: null,
    });
  });
});

describe('EwayBillsService.dispatchFrom', () => {
  function setup() {
    const prisma = { shop: { findUnique: jest.fn().mockResolvedValue(registered) } };
    return { svc: new EwayBillsService(prisma as never), prisma };
  }
  const user = (shopId: string | null, tenantShopIds: string[] = []) => ({ id: 'u1', companyId: 'co-1', shopId, role: shopId ? RoleName.SALES : RoleName.OWNER, tenantShopIds }) as never;

  it("uses the user's own shop", async () => {
    const { svc, prisma } = setup();
    expect(await svc.dispatchFrom(user('s1'))).toMatchObject({ shopId: 's1', fromGstin: '29ABCDE1234F1Z5' });
    expect(prisma.shop.findUnique.mock.calls[0][0].where).toEqual({ id: 's1' });
  });

  it('asks for a shop when the user has none and gave none', async () => {
    const { svc } = setup();
    await expect(svc.dispatchFrom(user(null))).rejects.toBeInstanceOf(BadRequestException);
  });

  it("refuses a shop-bound user another shop's details", async () => {
    const { svc } = setup();
    await expect(svc.dispatchFrom(user('s1'), 's2')).rejects.toBeInstanceOf(ForbiddenException);
  });
});
