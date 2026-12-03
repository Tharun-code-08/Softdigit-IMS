import 'reflect-metadata';
import { BadRequestException, HttpStatus, NotFoundException, RequestMethod } from '@nestjs/common';
import { HTTP_CODE_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { JwtService } from '@nestjs/jwt';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { SYSTEM_ACCESS_KEY } from '../../common/decorators/system-access.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { ConfirmSupplierDeletionDto } from './dto/confirm-supplier-deletion.dto';
import { SuppliersController } from './suppliers.controller';
import { SuppliersService } from './suppliers.service';

const SECRET = 'supplier-delete-spec-secret';
const SUPPLIER_ID = '11111111-1111-4111-8111-111111111111';

function setup() {
  const prisma = {
    supplier: { findUnique: jest.fn(), update: jest.fn() },
  };
  const jwt = new JwtService({ secret: SECRET });
  const service = new SuppliersService(prisma as never, {} as never, jwt, { get: jest.fn() } as never);
  return { service, prisma, jwt };
}

/** Builds a token the way SuppliersService.createDeletionToken does. */
function issueToken(jwt: JwtService, overrides: Record<string, unknown> = {}) {
  return jwt.sign({
    typ: 'supplier-delete-confirm',
    sub: SUPPLIER_ID,
    requestedBy: 'user-1',
    requestedByName: 'buyer@example.com',
    exp: Math.floor(Date.now() / 1000) + 3600,
    ...overrides,
  });
}

const activeSupplier = { id: SUPPLIER_ID, supplierName: 'Acme Traders', supplierCode: 'SUP-001', deletedAt: null };

describe('SuppliersController confirm-deletion routes', () => {
  const proto = SuppliersController.prototype as unknown as Record<string, object>;
  const handlers = Object.getOwnPropertyNames(SuppliersController.prototype)
    .filter((name) => name !== 'constructor')
    .map((name) => ({ name, handler: proto[name] }))
    .filter(({ handler }) => Reflect.getMetadata(METHOD_METADATA, handler) !== undefined);

  it('no GET route reaches confirm-deletion (link scanners must not delete a supplier)', () => {
    const getConfirm = handlers.filter(
      ({ handler }) =>
        Reflect.getMetadata(METHOD_METADATA, handler) === RequestMethod.GET &&
        String(Reflect.getMetadata(PATH_METADATA, handler)).includes('confirm-deletion'),
    );
    expect(getConfirm).toEqual([]);
  });

  it.each([
    ['confirmDeletion', 'confirm-deletion'],
    ['previewDeletion', 'confirm-deletion/preview'],
  ])('%s is a public, throttled POST %s that answers 200', (name, path) => {
    const handler = proto[name];
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(path);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, handler)).toBe(HttpStatus.OK);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, handler)).toBe(true);
    expect(String(Reflect.getMetadata(SYSTEM_ACCESS_KEY, handler)).length).toBeGreaterThan(20);
    expect(Reflect.getMetadata('THROTTLER:LIMITauth', handler)).toBe(10);
  });

  it('passes the body token to the service', async () => {
    const suppliers = {
      confirmDeletion: jest.fn().mockResolvedValue({ success: true }),
      previewDeletion: jest.fn().mockResolvedValue({ supplierName: 'Acme' }),
    };
    const controller = new SuppliersController(suppliers as never);
    await controller.confirmDeletion({ token: 'abc' });
    await controller.previewDeletion({ token: 'def' });
    expect(suppliers.confirmDeletion).toHaveBeenCalledWith('abc');
    expect(suppliers.previewDeletion).toHaveBeenCalledWith('def');
  });
});

describe('ConfirmSupplierDeletionDto', () => {
  const errorsFor = async (body: unknown) =>
    (await validate(plainToInstance(ConfirmSupplierDeletionDto, body as object))).map((e) => e.property);

  it('accepts a token string', async () => {
    expect(await errorsFor({ token: 'a.b.c' })).toEqual([]);
  });

  it.each([
    ['missing', {}],
    ['empty', { token: '' }],
    ['not a string', { token: 42 }],
    ['too long', { token: 'x'.repeat(4097) }],
  ])('rejects a %s token', async (_label, body) => {
    expect(await errorsFor(body)).toEqual(['token']);
  });
});

describe('SuppliersService.confirmDeletion', () => {
  it('soft-deletes the supplier for a valid token', async () => {
    const { service, prisma, jwt } = setup();
    prisma.supplier.findUnique.mockResolvedValue(activeSupplier);
    prisma.supplier.update.mockResolvedValue({});

    await expect(service.confirmDeletion(issueToken(jwt))).resolves.toEqual({
      success: true,
      alreadyDeleted: false,
      supplierName: 'Acme Traders',
      supplierCode: 'SUP-001',
      message: 'Supplier deleted successfully.',
    });
    expect(prisma.supplier.update).toHaveBeenCalledWith({
      where: { id: SUPPLIER_ID },
      data: { isActive: false, deletedAt: expect.any(Date) },
    });
  });

  it('a token that was already used deletes nothing more and says so', async () => {
    const { service, prisma, jwt } = setup();
    prisma.supplier.findUnique.mockResolvedValue({ ...activeSupplier, deletedAt: new Date() });

    await expect(service.confirmDeletion(issueToken(jwt))).resolves.toMatchObject({
      success: true,
      alreadyDeleted: true,
      message: 'Supplier was already deleted.',
    });
    expect(prisma.supplier.update).not.toHaveBeenCalled();
  });

  it.each([
    ['missing', () => ''],
    ['blank', () => '   '],
    ['garbage', () => 'not-a-jwt'],
    ['expired', (jwt: JwtService) => issueToken(jwt, { exp: Math.floor(Date.now() / 1000) - 60 })],
    ['of another type', (jwt: JwtService) => issueToken(jwt, { typ: 'password-reset' })],
    ['without a supplier', (jwt: JwtService) => issueToken(jwt, { sub: undefined })],
    ['signed with another key', () => new JwtService({ secret: 'other' }).sign({ typ: 'supplier-delete-confirm', sub: SUPPLIER_ID })],
  ])('rejects a %s token without touching the supplier', async (_label, make) => {
    const { service, prisma, jwt } = setup();
    await expect(service.confirmDeletion(make(jwt))).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.supplier.findUnique).not.toHaveBeenCalled();
    expect(prisma.supplier.update).not.toHaveBeenCalled();
  });

  it('404s when the supplier no longer exists', async () => {
    const { service, prisma, jwt } = setup();
    prisma.supplier.findUnique.mockResolvedValue(null);
    await expect(service.confirmDeletion(issueToken(jwt))).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.supplier.update).not.toHaveBeenCalled();
  });

  it('accepts the token SuppliersService itself issues', async () => {
    const { service, prisma, jwt } = setup();
    const issued = (service as unknown as { createDeletionToken(id: string, u: RequestUser): string }).createDeletionToken(
      SUPPLIER_ID,
      { id: 'user-1', email: 'buyer@example.com' } as RequestUser,
    );
    expect(jwt.decode(issued)).toMatchObject({ typ: 'supplier-delete-confirm', sub: SUPPLIER_ID });
    prisma.supplier.findUnique.mockResolvedValue(activeSupplier);
    await expect(service.previewDeletion(issued)).resolves.toMatchObject({ supplierName: 'Acme Traders' });
  });
});

describe('SuppliersService.previewDeletion', () => {
  it('shows what would be deleted and who asked, without deleting', async () => {
    const { service, prisma, jwt } = setup();
    prisma.supplier.findUnique.mockResolvedValue(activeSupplier);

    await expect(service.previewDeletion(issueToken(jwt))).resolves.toEqual({
      supplierName: 'Acme Traders',
      supplierCode: 'SUP-001',
      requestedByName: 'buyer@example.com',
      alreadyDeleted: false,
    });
    expect(prisma.supplier.update).not.toHaveBeenCalled();
  });

  it('reports an already-deleted supplier', async () => {
    const { service, prisma, jwt } = setup();
    prisma.supplier.findUnique.mockResolvedValue({ ...activeSupplier, deletedAt: new Date() });
    await expect(service.previewDeletion(issueToken(jwt))).resolves.toMatchObject({ alreadyDeleted: true });
    expect(prisma.supplier.update).not.toHaveBeenCalled();
  });

  it('rejects an expired token', async () => {
    const { service, prisma, jwt } = setup();
    await expect(
      service.previewDeletion(issueToken(jwt, { exp: Math.floor(Date.now() / 1000) - 60 })),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.supplier.findUnique).not.toHaveBeenCalled();
  });

  it('404s when the supplier no longer exists', async () => {
    const { service, prisma, jwt } = setup();
    prisma.supplier.findUnique.mockResolvedValue(null);
    await expect(service.previewDeletion(issueToken(jwt))).rejects.toBeInstanceOf(NotFoundException);
  });
});
