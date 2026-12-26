import { SetMetadata, type Type } from '@nestjs/common';

export const ONE_NAME_IN_USAGE_KEY = 'oneNameInUsage';

/**
 * The usage of the organisation counts every request of this controller under one name, without the step and without
 * the HTTP method. For steps whose name alone says something about a person. `name`: that of another controller, when the one of
 * this controller would say too much.
 */
export const OneNameInUsage = (name: string | true = true) => SetMetadata(ONE_NAME_IN_USAGE_KEY, name);

/** The one name that counts for all requests of a controller. Null: each step has its own. */
export function oneNameInUsage(controller: Pick<Type, 'name'>): string | null {
  const name = Reflect.getMetadata(ONE_NAME_IN_USAGE_KEY, controller) as string | true | undefined;
  return name === true ? controller.name : (name ?? null);
}
