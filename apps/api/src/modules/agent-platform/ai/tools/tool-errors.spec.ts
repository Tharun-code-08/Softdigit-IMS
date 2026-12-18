import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { toolErrorForModel } from './tool-errors';

describe('toolErrorForModel', () => {
  it('passes the refusal a tool wrote for people', () => {
    expect(toolErrorForModel(new ForbiddenException('You may not purchase for that shop.'))).toBe('You may not purchase for that shop.');
  });

  it('keeps a refusal within its cap', () => {
    const long = 'x'.repeat(1_000);
    expect(toolErrorForModel(new BadRequestException(long))).toHaveLength(300);
  });

  it('hides a database error with its table and constraint names', () => {
    const err = new Error('Invalid `prisma.agentTask.create()` invocation: Table `softdigit.tenant_secret` does not exist');
    (err as unknown as { name: string }).name = 'PrismaClientKnownRequestError';
    const told = toolErrorForModel(err);
    expect(told).toBe('A database problem stopped that lookup.');
    expect(told).not.toContain('tenant_secret');
  });

  it('hides a generic internal error and its stack', () => {
    expect(toolErrorForModel(new TypeError('Cannot read properties of undefined'))).toBe('An internal error stopped that lookup.');
  });

  it('tells a timeout plainly', () => {
    const err = new Error('find_low_stock timed out after 5000 ms');
    (err as unknown as { name: string }).name = 'ToolTimeoutError';
    expect(toolErrorForModel(err)).toBe('The lookup could not finish in time.');
  });

  it('answers something for a thrown non-error', () => {
    expect(toolErrorForModel('broken')).toBe('An internal error stopped that lookup.');
  });
});
