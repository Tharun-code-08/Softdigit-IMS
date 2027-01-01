import { ArgumentsHost, BadRequestException, ConflictException, InternalServerErrorException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AllExceptionsFilter } from './all-exceptions.filter';
import { PHONE_NOT_AVAILABLE, PHONE_SERVER_FAULT } from './phone-words';

const PHONE = { 'x-client': 'mobile-app', 'x-device-id': 'device-words-01' };

function answer(exception: unknown, headers: Record<string, string>) {
  const json = jest.fn();
  const status = jest.fn().mockReturnValue({ json });
  const host = {
    switchToHttp: () => ({ getResponse: () => ({ status }), getRequest: () => ({ method: 'POST', originalUrl: '/x', headers, requestId: 'req-1' }) }),
  } as unknown as ArgumentsHost;
  const filter = new AllExceptionsFilter();
  jest.spyOn((filter as unknown as { logger: { error: () => void } }).logger, 'error').mockImplementation(() => undefined);
  filter.catch(exception, host);
  return { status: status.mock.calls[0][0] as number, error: json.mock.calls[0][0].error as { code: string; message: string; details?: unknown; requestId: string } };
}

describe('what a phone app is told', () => {
  const setup = new ServiceUnavailableException('Email is not set up on this server, so the address cannot be changed now.');
  const schema = new Prisma.PrismaClientKnownRequestError('relation does not exist', { code: 'P2021', clientVersion: 'test' });

  it('replaces sentences about the server’s set-up and faults, keeping the code and the request id', () => {
    expect(answer(setup, PHONE).error).toEqual({ code: 'SERVICE_UNAVAILABLE', message: PHONE_NOT_AVAILABLE, requestId: 'req-1' });
    const drift = answer(schema, PHONE);
    expect(drift.status).toBe(503);
    expect(drift.error.code).toBe('SCHEMA_OUT_OF_DATE');
    expect(drift.error.message).not.toContain('prisma');
    expect(answer(new InternalServerErrorException('Default account missing from the chart: sales'), PHONE).error.message).toBe(PHONE_SERVER_FAULT);
    const unknown = answer(new Error('boom at line 3'), PHONE).error;
    expect(unknown).toEqual({ code: 'INTERNAL_ERROR', message: PHONE_SERVER_FAULT, requestId: 'req-1' });
  });

  it('does not pass the database’s words on for a row it did not find', () => {
    const gone = new Prisma.PrismaClientKnownRequestError('gone', { code: 'P2025', clientVersion: 'test', meta: { cause: 'No record was found for an update.' } });
    expect(answer(gone, PHONE).error.message).toBe('The requested record could not be found');
    expect(answer(gone, {}).error.message).toBe('No record was found for an update.');
  });

  it('keeps the sentences written for people', () => {
    expect(answer(new ConflictException('This customer already exists'), PHONE).error.message).toBe('This customer already exists');
    expect(answer(new ServiceUnavailableException('Files cannot be checked at the moment.'), PHONE).error.message).toBe('Files cannot be checked at the moment.');
    expect(answer(new BadRequestException('Two-step verification is not set up for this account.'), PHONE).error.message).toContain('not set up for this account');
  });

  it('changes nothing for any other client', () => {
    for (const headers of [{}, { 'x-client': 'hr-app', 'x-device-id': 'device-words-02' }, { ...PHONE, origin: 'https://app.example.com' }] as Record<string, string>[]) {
      expect(answer(setup, headers).error.message).toContain('on this server');
      expect(answer(schema, headers).error.message).toContain('prisma migrate deploy');
    }
  });
});
