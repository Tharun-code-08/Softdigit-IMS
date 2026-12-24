import {
  ArgumentsHost,
  BadRequestException,
  HttpException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AllExceptionsFilter } from './all-exceptions.filter';
import { refusal } from '../auth/sign-in-refusals';
import { InsufficientStockException } from '../exceptions/domain.exceptions';

function fakeHost(): {
  host: ArgumentsHost;
  status: jest.Mock;
  json: jest.Mock;
} {
  const json = jest.fn();
  const status = jest.fn().mockReturnValue({ json });
  const response = { status };
  const request = { method: 'POST', originalUrl: '/x', headers: {}, requestId: 'req-1' };
  const host: ArgumentsHost = {
    switchToHttp: () =>
      ({
        getResponse: () => response,
        getRequest: () => request,
      }) as unknown as ReturnType<ArgumentsHost['switchToHttp']>,
  } as unknown as ArgumentsHost;
  return { host, status, json };
}

describe('AllExceptionsFilter', () => {
  let filter: AllExceptionsFilter;

  beforeEach(() => {
    filter = new AllExceptionsFilter();
    // Filter logs at error level for unhandled errors; silence to keep test output clean.
    jest.spyOn((filter as any).logger, 'error').mockImplementation(() => undefined);
  });

  it('returns 422 + INSUFFICIENT_STOCK for InsufficientStockException', () => {
    const { host, status, json } = fakeHost();
    filter.catch(
      new InsufficientStockException('not enough stock', [
        { productId: 'p1', productCode: 'P-1', available: '0', requested: '1' },
      ]),
      host,
    );
    expect(status).toHaveBeenCalledWith(422);
    expect(json.mock.calls[0][0].error.code).toBe('INSUFFICIENT_STOCK');
  });

  it('passes through HttpException status & message', () => {
    const { host, status, json } = fakeHost();
    filter.catch(new BadRequestException('bad'), host);
    expect(status).toHaveBeenCalledWith(400);
    expect(json.mock.calls[0][0].error.message).toBe('bad');
  });

  it('gives BAD_CHECK_IN only for a check-in that arrived and is no JSON, never for one that was cut off', () => {
    const codeOf = (path: string, type: string) => {
      const { host, json } = fakeHost();
      host.switchToHttp().getRequest<{ originalUrl: string }>().originalUrl = path;
      filter.catch(new BadRequestException('x', { cause: { type, status: 400 } }), host);
      return json.mock.calls[0][0].error.code;
    };
    expect(codeOf('/api/v1/hr/me/punches', 'entity.parse.failed')).toBe('BAD_CHECK_IN');
    expect(codeOf('/api/v1/hr/me/punches', 'request.aborted')).toBe('BAD_REQUEST');
    expect(codeOf('/api/v1/hr/me/punches', 'request.size.invalid')).toBe('BAD_REQUEST');
    expect(codeOf('/api/v1/hr/me/punches/1/photo', 'entity.parse.failed')).toBe('BAD_REQUEST');
  });

  it('answers a refused sign-in with its reason, the wait and the message', () => {
    const { host, status, json } = fakeHost();
    filter.catch(new HttpException(refusal(429, 'CODE_LIMIT', 'Try again later.', { retryAfterSeconds: 360 }), 429), host);
    expect(status).toHaveBeenCalledWith(429);
    expect(json).toHaveBeenCalledWith({
      success: false,
      error: { code: 'CODE_LIMIT', message: 'Try again later.', details: { retryAfterSeconds: 360 }, requestId: 'req-1' },
    });
  });

  it('maps Prisma P2002 to 409 with friendly message for email conflicts', () => {
    const err = new Prisma.PrismaClientKnownRequestError('unique', {
      code: 'P2002',
      clientVersion: 't',
      meta: { target: ['email'] },
    });
    const { host, status, json } = fakeHost();
    filter.catch(err, host);
    expect(status).toHaveBeenCalledWith(409);
    expect(json.mock.calls[0][0].error.code).toBe('UNIQUE_CONSTRAINT_VIOLATION');
    expect(json.mock.calls[0][0].error.message).toMatch(/email/i);
  });

  // Shapes observed from @prisma/adapter-pg (Prisma 7) against Postgres.
  const adapterError = (code: string, cause: Record<string, unknown>) =>
    new Prisma.PrismaClientKnownRequestError('adapter', {
      code,
      clientVersion: 't',
      meta: { driverAdapterError: { name: 'DriverAdapterError', cause } },
    });

  it('maps an adapter unique violation using the constraint index name', () => {
    const { host, status, json } = fakeHost();
    filter.catch(
      adapterError('P2002', { originalCode: '23505', kind: 'UniqueConstraintViolation', constraint: { index: 'users_email_key' } }),
      host,
    );
    expect(status).toHaveBeenCalledWith(409);
    expect(json.mock.calls[0][0].error.message).toMatch(/email/i);
  });

  it('maps the stock trigger RAISE through the adapter to 422', () => {
    const { host, status, json } = fakeHost();
    filter.catch(
      adapterError('P2010', { originalCode: 'P0001', kind: 'postgres', message: 'INSUFFICIENT_STOCK_DB: product x' }),
      host,
    );
    expect(status).toHaveBeenCalledWith(422);
    expect(json.mock.calls[0][0].error.code).toBe('INSUFFICIENT_STOCK');
  });

  it('maps a ledger guard RAISE (posted document, locked period) to 409 with its own message', () => {
    const { host, status, json } = fakeHost();
    filter.catch(
      adapterError('P2010', { originalCode: '23514', kind: 'postgres', message: 'ACCOUNTING_POSTED_DOCUMENT: total_value of this invoice cannot change after it has been posted to the ledger' }),
      host,
    );
    expect(status).toHaveBeenCalledWith(409);
    expect(json.mock.calls[0][0].error).toMatchObject({
      code: 'ACCOUNTING_POSTED_DOCUMENT',
      message: 'total_value of this invoice cannot change after it has been posted to the ledger',
    });
  });

  it('maps an adapter invalid-uuid error to 400 INVALID_IDENTIFIER', () => {
    const { host, status, json } = fakeHost();
    filter.catch(adapterError('P2007', { originalCode: '22P02', kind: 'InvalidInputValue' }), host);
    expect(status).toHaveBeenCalledWith(400);
    expect(json.mock.calls[0][0].error.code).toBe('INVALID_IDENTIFIER');
  });

  it('maps idempotency_key collisions to a friendly message', () => {
    const err = new Prisma.PrismaClientKnownRequestError('unique', {
      code: 'P2002',
      clientVersion: 't',
      meta: { target: ['idempotency_key'] },
    });
    const { host, json } = fakeHost();
    filter.catch(err, host);
    expect(json.mock.calls[0][0].error.message).toMatch(/idempotency/i);
  });

  it('maps Prisma P2025 to 404 RECORD_NOT_FOUND', () => {
    const err = new Prisma.PrismaClientKnownRequestError('not found', {
      code: 'P2025',
      clientVersion: 't',
      meta: { cause: 'No record matched' },
    });
    const { host, status, json } = fakeHost();
    filter.catch(err, host);
    expect(status).toHaveBeenCalledWith(404);
    expect(json.mock.calls[0][0].error.code).toBe('RECORD_NOT_FOUND');
    expect(json.mock.calls[0][0].error.message).toBe('No record matched');
  });

  it('maps Prisma P2003 to 409 FK violation', () => {
    const err = new Prisma.PrismaClientKnownRequestError('fk', {
      code: 'P2003',
      clientVersion: 't',
      meta: { field_name: 'shop_id' },
    });
    const { host, status, json } = fakeHost();
    filter.catch(err, host);
    expect(status).toHaveBeenCalledWith(409);
    expect(json.mock.calls[0][0].error.code).toBe('FOREIGN_KEY_CONSTRAINT_VIOLATION');
  });

  it('maps Prisma P2014 to 400 RELATION_VIOLATION', () => {
    const err = new Prisma.PrismaClientKnownRequestError('rel', {
      code: 'P2014',
      clientVersion: 't',
    });
    const { host, status, json } = fakeHost();
    filter.catch(err, host);
    expect(status).toHaveBeenCalledWith(400);
    expect(json.mock.calls[0][0].error.code).toBe('RELATION_VIOLATION');
  });

  it('maps PrismaClientValidationError to 400', () => {
    const { host, status, json } = fakeHost();
    filter.catch(new Prisma.PrismaClientValidationError('bad payload', { clientVersion: 't' }), host);
    expect(status).toHaveBeenCalledWith(400);
    expect(json.mock.calls[0][0].error.code).toBe('VALIDATION_ERROR');
  });

  it('maps INSUFFICIENT_STOCK_DB raised by trigger to 422', () => {
    const err = new Prisma.PrismaClientKnownRequestError(
      'something INSUFFICIENT_STOCK_DB happened',
      { code: 'P0001', clientVersion: 't' },
    );
    const { host, status, json } = fakeHost();
    filter.catch(err, host);
    expect(status).toHaveBeenCalledWith(422);
    expect(json.mock.calls[0][0].error.code).toBe('INSUFFICIENT_STOCK');
  });

  it('falls back to 500 INTERNAL_ERROR for unknown errors and hides details by default', () => {
    delete process.env.APP_DEBUG;
    const { host, status, json } = fakeHost();
    filter.catch(new Error('boom'), host);
    expect(status).toHaveBeenCalledWith(500);
    expect(json.mock.calls[0][0].error.code).toBe('INTERNAL_ERROR');
    expect(json.mock.calls[0][0].error.message).toBe('An unexpected error occurred');
    expect(json.mock.calls[0][0].error.details).toBeUndefined();
  });

  it('exposes the message and stack snippet when APP_DEBUG=true', () => {
    process.env.APP_DEBUG = 'true';
    try {
      const { host, json } = fakeHost();
      filter.catch(new Error('boom'), host);
      expect(json.mock.calls[0][0].error.message).toBe('boom');
      expect(json.mock.calls[0][0].error.details).toBeDefined();
    } finally {
      delete process.env.APP_DEBUG;
    }
  });

  it('never sends error details in production, even with APP_DEBUG=true', () => {
    const nodeEnv = process.env.NODE_ENV;
    process.env.APP_DEBUG = 'true';
    process.env.NODE_ENV = 'production';
    try {
      const { host, json } = fakeHost();
      filter.catch(new Error('database password is hunter2'), host);
      expect(json.mock.calls[0][0].error.message).toBe('An unexpected error occurred');
      expect(json.mock.calls[0][0].error.details).toBeUndefined();
    } finally {
      delete process.env.APP_DEBUG;
      process.env.NODE_ENV = nodeEnv;
    }
  });

  it('logs unexpected Prisma errors instead of answering silently', () => {
    const err = new Prisma.PrismaClientKnownRequestError('boom', { code: 'P2010', clientVersion: 't' });
    const { host, status, json } = fakeHost();
    filter.catch(err, host);
    expect(status).toHaveBeenCalledWith(400);
    expect(json.mock.calls[0][0].error.code).toBe('DATABASE_ERROR');
    expect((filter as any).logger.error).toHaveBeenCalled();
  });

  it('maps a pool timeout (P2024) to 503 DATABASE_BUSY', () => {
    const err = new Prisma.PrismaClientKnownRequestError('timeout', { code: 'P2024', clientVersion: 't' });
    const { host, status, json } = fakeHost();
    filter.catch(err, host);
    expect(status).toHaveBeenCalledWith(503);
    expect(json.mock.calls[0][0].error.code).toBe('DATABASE_BUSY');
  });

  it('maps a write conflict (P2034) to 409 TRANSACTION_CONFLICT without logging it', () => {
    const err = new Prisma.PrismaClientKnownRequestError('conflict', { code: 'P2034', clientVersion: 't' });
    const { host, status, json } = fakeHost();
    filter.catch(err, host);
    expect(status).toHaveBeenCalledWith(409);
    expect(json.mock.calls[0][0].error.code).toBe('TRANSACTION_CONFLICT');
    expect((filter as any).logger.error).not.toHaveBeenCalled();
  });

  it('maps a write conflict the driver adapter reports at commit to 409 TRANSACTION_CONFLICT without logging it', () => {
    const err = Object.assign(new Error('TransactionWriteConflict'), { name: 'DriverAdapterError', cause: { kind: 'TransactionWriteConflict' } });
    const { host, status, json } = fakeHost();
    filter.catch(err, host);
    expect(status).toHaveBeenCalledWith(409);
    expect(json.mock.calls[0][0].error.code).toBe('TRANSACTION_CONFLICT');
    expect((filter as any).logger.error).not.toHaveBeenCalled();
  });

  it('maps a write conflict in a raw statement (P2010) to 409 TRANSACTION_CONFLICT without logging it', () => {
    const driverAdapterError = Object.assign(new Error('TransactionWriteConflict'), { name: 'DriverAdapterError', cause: { kind: 'TransactionWriteConflict', originalCode: '40001' } });
    const err = new Prisma.PrismaClientKnownRequestError('Raw query failed.', { code: 'P2010', clientVersion: 't', meta: { driverAdapterError } });
    const { host, status, json } = fakeHost();
    filter.catch(err, host);
    expect(status).toHaveBeenCalledWith(409);
    expect(json.mock.calls[0][0].error.code).toBe('TRANSACTION_CONFLICT');
    expect((filter as any).logger.error).not.toHaveBeenCalled();
  });

  it('logs HttpExceptions with a 5xx status', () => {
    const { host } = fakeHost();
    filter.catch(new ServiceUnavailableException('down'), host);
    expect((filter as any).logger.error).toHaveBeenCalled();
  });

  it('does not log 4xx HttpExceptions', () => {
    const { host } = fakeHost();
    filter.catch(new BadRequestException('bad'), host);
    expect((filter as any).logger.error).not.toHaveBeenCalled();
  });

  it('passes a 404 NotFoundException through unchanged', () => {
    const { host, status, json } = fakeHost();
    filter.catch(new NotFoundException('gone'), host);
    expect(status).toHaveBeenCalledWith(404);
    expect(json.mock.calls[0][0].error.message).toBe('gone');
  });
});
