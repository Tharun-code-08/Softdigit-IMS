import { toast } from 'sonner';

/**
 * The warnings an API response carries in its X-Warnings header (a URI-encoded JSON array of messages), about
 * something that went through anyway, such as an expense posted over a budget set to warn. Unreadable → none.
 */
export function readWarnings(header: unknown): string[] {
  if (typeof header !== 'string' || !header) return [];
  try {
    const parsed: unknown = JSON.parse(decodeURIComponent(header));
    return Array.isArray(parsed) ? parsed.filter((w): w is string => typeof w === 'string' && w.length > 0) : [];
  } catch {
    return [];
  }
}

/** Shows each warning of a response as a lasting toast. */
export function showResponseWarnings(headers: unknown): void {
  const value = headers && typeof headers === 'object' ? (headers as Record<string, unknown>)['x-warnings'] : undefined;
  for (const warning of readWarnings(value)) toast.warning(warning, { duration: 12_000 });
}
