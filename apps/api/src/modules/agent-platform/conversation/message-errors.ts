/**
 * Prisma's unique-violation code. On the WhatsApp path it means Meta delivered the same message
 * twice while the first copy was still being saved — a duplicate to ignore quietly, not an error.
 */
export function isDuplicateMessageError(err: unknown): boolean {
  return (err as { code?: unknown } | null)?.code === 'P2002';
}
