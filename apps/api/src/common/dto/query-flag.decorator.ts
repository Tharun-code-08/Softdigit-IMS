import { Transform } from 'class-transformer';

/**
 * A yes or no in a query string, for a field with `@IsBoolean()`. The query is text, and the request pipe turns any text into
 * `true` before a transform sees the value, "false" too: so this reads what was really sent. Anything else counts as not sent.
 */
export const QueryFlag = (): PropertyDecorator =>
  Transform(({ obj, key }) => {
    const sent = (obj as Record<string, unknown>)[key];
    if (sent === true || sent === 'true' || sent === '1') return true;
    return sent === false || sent === 'false' || sent === '0' ? false : undefined;
  });
