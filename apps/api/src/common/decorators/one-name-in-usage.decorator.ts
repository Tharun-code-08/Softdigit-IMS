import { SetMetadata } from '@nestjs/common';

export const ONE_NAME_IN_USAGE_KEY = 'oneNameInUsage';

/**
 * The usage of the organisation counts every request of this controller under one name, without the step and without
 * the HTTP method. For steps whose name alone says something about a person.
 */
export const OneNameInUsage = () => SetMetadata(ONE_NAME_IN_USAGE_KEY, true);
