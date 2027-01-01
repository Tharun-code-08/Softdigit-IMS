import { BadRequestException, ConflictException } from '@nestjs/common';
import { asOf, assertAsOf, unmodifiedSince } from './record-version';

describe('record version', () => {
  const opened = '2027-01-01T10:00:00.123Z';

  it('reads the time a form was opened with, and nothing where none was sent', () => {
    expect(unmodifiedSince(opened)?.toISOString()).toBe(opened);
    expect(unmodifiedSince(undefined)).toBeNull();
    expect(unmodifiedSince('  ')).toBeNull();
    expect(() => unmodifiedSince('yesterday')).toThrow(BadRequestException);
  });

  it('covers the microseconds the answer left out', () => {
    expect(asOf(new Date(opened))).toEqual({ updatedAt: { gte: new Date(opened), lt: new Date('2027-01-01T10:00:00.124Z') } });
    expect(asOf(null)).toEqual({});
  });

  it('refuses another version with a code the app knows', () => {
    const since = new Date(opened);
    expect(() => assertAsOf(new Date(opened), since, 'changed')).not.toThrow();
    expect(() => assertAsOf(opened, since, 'changed')).not.toThrow();
    expect(() => assertAsOf(new Date('2027-01-01T10:05:00.000Z'), null, 'changed')).not.toThrow();
    try {
      assertAsOf(new Date('2027-01-01T10:05:00.000Z'), since, 'changed');
      throw new Error('not refused');
    } catch (error) {
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toEqual({ code: 'RECORD_CHANGED', message: 'changed' });
    }
  });
});
