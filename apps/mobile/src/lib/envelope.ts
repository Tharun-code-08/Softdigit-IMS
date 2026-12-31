import { serverWords } from '@/lib/errors';

export function unwrapData<T>(payload: unknown): T {
  if (!payload || typeof payload !== 'object') return payload as T;
  const envelope = payload as { data?: T };
  if ('data' in envelope && envelope.data !== undefined) return envelope.data as T;
  return payload as T;
}

/** The server's words about a refusal, or undefined when it did not answer (see lib/errors). */
export function extractApiError(error: unknown): string | undefined {
  return serverWords(error);
}
