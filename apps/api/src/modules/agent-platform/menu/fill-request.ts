import { TYPED_MAX } from './typed-limit';

/** "fill", "fill in", "fill #12": the Fill in button under a draft that still needs something (or the same, typed). */
const FILL = /^\s*fill(?:\s+in)?(?:\s+#?(\d{1,9}))?\s*$/i;

export function parseFillRequest(text: string): { taskNumber?: number } | null {
  if (text.length > TYPED_MAX) return null;
  const m = FILL.exec(text);
  if (!m) return null;
  return m[1] ? { taskNumber: Number(m[1]) } : {};
}
