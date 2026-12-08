import { applyDecorators, SetMetadata } from '@nestjs/common';
import type { ModuleKey } from './module-registry';

export const REQUIRES_MODULE_KEY = 'requiresModule';
/** Further modules a route needs switched on, besides the one it belongs to (see RequiresModule). */
export const ALSO_REQUIRES_MODULES_KEY = 'alsoRequiresModules';

/**
 * Marks a controller (or a single handler) as part of a tenant module. When the
 * company's config disables that module, ModuleEnabledGuard refuses the request
 * with 403 MODULE_DISABLED. Named to avoid clashing with NestJS's `@Module`.
 *
 * `also` names further modules that must be on too: TDS belongs to Compliance and
 * needs the books, so its controllers say `@RequiresModule('compliance', 'accounting')`.
 * They are kept under their own metadata key, because the module a route belongs to
 * (the first one) alone decides its plan feature and its custom fields.
 */
export const RequiresModule = (key: ModuleKey, ...also: ModuleKey[]) =>
  also.length ? applyDecorators(SetMetadata(REQUIRES_MODULE_KEY, key), SetMetadata(ALSO_REQUIRES_MODULES_KEY, also)) : SetMetadata(REQUIRES_MODULE_KEY, key);
