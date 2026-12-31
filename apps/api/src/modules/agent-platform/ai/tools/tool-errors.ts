/**
 * What a failing tool may say back to the model (and so, sooner or later, to a person). The
 * business refusals a tool throws on purpose (ToolRefusal, or a Nest exception) are written for people and pass through; anything
 * else — a Prisma error with table and constraint names, a stack line, a stack of ids — is
 * replaced by a general line. The full error is logged where it happened.
 */

const BUSINESS_ERRORS = new Set([
  'ToolRefusal',
  'DraftEditError',
  'ForbiddenException',
  'NotFoundException',
  'BadRequestException',
  'ConflictException',
  'NotImplementedException',
]);

export function toolErrorForModel(err: unknown): string {
  const name = err instanceof Error ? (err.constructor.name !== 'Error' ? err.constructor.name : err.name) : '';
  if (name === 'ToolTimeoutError') return 'The lookup could not finish in time.';
  if (BUSINESS_ERRORS.has(name)) {
    const message = err instanceof Error ? err.message : '';
    return (message.trim() || 'That lookup was refused.').slice(0, 300);
  }
  if (name.startsWith('PrismaClient')) return 'A database problem stopped that lookup.';
  return 'An internal error stopped that lookup.';
}
