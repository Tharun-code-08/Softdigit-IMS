import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import { readIdempotencyKey } from '../context/idempotency-header';

/** The request's `Idempotency-Key` (or `X-Idempotency-Key`), for a create that answers a send again with what it made. */
export const SaveKey = createParamDecorator((_data: unknown, context: ExecutionContext): string | undefined => {
  const request = context.switchToHttp().getRequest<{ headers: Record<string, string | string[] | undefined> }>();
  return readIdempotencyKey(request.headers) ?? undefined;
});
