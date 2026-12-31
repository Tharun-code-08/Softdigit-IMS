import { useState } from 'react';
import { describeError, renameFields, type FieldErrors } from '@/lib/errors';

/**
 * A form's messages from a refusal, by its own field names:
 *
 *   const wrong = useFieldErrors({ productCode: 'code' });
 *   wrong.show(error);                       // in the save's catch
 *   <Input error={wrong.fields.code} />      // on each field
 *   wrong.clear(patch);                      // when the person edits
 */
export function useFieldErrors(names: Record<string, string> = {}) {
  const [fields, setFields] = useState<FieldErrors>({});
  return {
    fields,
    show: (error: unknown) => setFields(renameFields(describeError(error).fields, names)),
    clear: (changed: object) =>
      setFields((current) => {
        if (!Object.keys(changed).some((key) => key in current)) return current;
        const next = { ...current };
        for (const key of Object.keys(changed)) delete next[key];
        return next;
      }),
  };
}
