import { SetMetadata } from '@nestjs/common';

export const SYSTEM_ACCESS_KEY = 'systemAccessReason';

/**
 * On a @Public() route (or controller): run the request with system access,
 * so row-level security does not limit it to one company, and say why (#239).
 * A public route has no signed-in tenant. Without this it sees no tenant data
 * at all: it must find what it needs by token, email or provider reference,
 * across companies, before it can act for one. Every grant is listed in
 * public-routes.spec.ts.
 */
export const SystemAccess = (reason: string) => SetMetadata(SYSTEM_ACCESS_KEY, reason);
