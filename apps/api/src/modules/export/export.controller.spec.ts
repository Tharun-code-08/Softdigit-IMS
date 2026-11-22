import { ForbiddenException, NotFoundException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { METHOD_METADATA } from '@nestjs/common/constants';
import { RoleName } from '@prisma/client';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { PERMISSIONS_KEY } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { ExportController } from './export.controller';

const ORDER_ID = '0b8f7c1e-1a2b-4c3d-8e9f-0a1b2c3d4e5f';
const FILE_NAME = '1c9e7d2f-2b3c-4d5e-9f0a-1b2c3d4e5f60.pdf';

const user = (overrides: Partial<RequestUser> = {}): RequestUser => ({
  id: 'user-1',
  email: 'u@example.com',
  role: RoleName.ADMIN,
  shopId: 'shop-1',
  companyId: 'co-1',
  tenantShopIds: ['shop-1', 'shop-2'],
  permissions: ['purchase_order:read'],
  ...overrides,
});

function contextFor(handler: string, requestUser: RequestUser): ExecutionContext {
  const request = { user: requestUser, params: {}, query: {}, body: {} };
  return {
    getHandler: () => (ExportController.prototype as unknown as Record<string, () => unknown>)[handler],
    getClass: () => ExportController,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

function makeController(order: { shopId: string } | null) {
  const prisma = { purchaseOrderHeader: { findFirst: jest.fn().mockResolvedValue(order) } };
  const queue = {
    getJob: jest.fn().mockResolvedValue({
      data: { type: 'po-pdf', purchaseOrderId: ORDER_ID },
      getState: jest.fn().mockResolvedValue('completed'),
      returnvalue: { downloadUrl: '/x', fileName: FILE_NAME },
    }),
  };
  const config = { get: jest.fn().mockReturnValue('./storage/exports') };
  const storage = { assertReadable: jest.fn().mockResolvedValue(undefined) };
  const controller = new ExportController(queue as never, config as never, prisma as never, storage as never);
  return { controller, prisma, storage };
}

describe('ExportController authorization', () => {
  const handlers = Object.getOwnPropertyNames(ExportController.prototype).filter(
    (name) => Reflect.getMetadata(METHOD_METADATA, (ExportController.prototype as unknown as Record<string, object>)[name]) !== undefined,
  );

  it('every export route declares a permission (the global guard enforces it)', () => {
    expect(handlers.sort()).toEqual(['file', 'legacyFile', 'status']);
    for (const name of handlers) {
      const required = Reflect.getMetadata(PERMISSIONS_KEY, (ExportController.prototype as unknown as Record<string, object>)[name]);
      expect({ name, required }).toEqual({ name, required: ['purchase_order:read'] });
    }
  });

  it('the permissions guard rejects a user without the permission (403) and admits one with it', () => {
    const guard = new PermissionsGuard(new Reflector());
    for (const name of handlers) {
      expect(() => guard.canActivate(contextFor(name, user({ permissions: ['goods_issue:read'] })))).toThrow(ForbiddenException);
      expect(guard.canActivate(contextFor(name, user()))).toBe(true);
    }
  });

  it('a user of another company gets 404 for the order export; the lookup is company-scoped', async () => {
    const { controller, prisma, storage } = makeController(null);
    const outsider = user({ companyId: 'co-2', tenantShopIds: ['shop-9'], shopId: 'shop-9' });

    await expect(controller.file(outsider, ORDER_ID, FILE_NAME, {} as never)).rejects.toBeInstanceOf(NotFoundException);
    await expect(controller.status(outsider, 'job-1')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.purchaseOrderHeader.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: ORDER_ID, shop: { companyId: 'co-2' } } }),
    );
    expect(storage.assertReadable).not.toHaveBeenCalled();
  });

  it('a shop-restricted user gets 403 for an export of another shop order', async () => {
    const { controller, storage } = makeController({ shopId: 'shop-2' });
    const shopUser = user({ role: RoleName.WAREHOUSE_STAFF, shopId: 'shop-1' });

    await expect(controller.file(shopUser, ORDER_ID, FILE_NAME, {} as never)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.status(shopUser, 'job-1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(storage.assertReadable).not.toHaveBeenCalled();
  });

  it('a user without a company context cannot export at all', async () => {
    const { controller } = makeController({ shopId: 'shop-1' });

    await expect(controller.status(user({ companyId: null, tenantShopIds: [] }), 'job-1')).rejects.toBeInstanceOf(ForbiddenException);
  });
});
