/**
 * The thread memory's pure parts: which fact a diagnostic call establishes, how facts merge across turns, and the
 * context lines the bot's prompt gets. All shaping only; the database reads and writes live in the service.
 */

/** One established fact: what it is and the exact value the chat settled on. */
export type ThreadFact = { key: string; value: string; at: string };

const MAX_FACTS = 12;

export type ToolCallFacts = { key: string; value: string };

/**
 * The identity a diagnostic call locks in: what the customer's question was about. The bot's own tool calls are the
 * harvest — no extra model call guesses it. Only calls whose input names something concrete yield a fact.
 */
export function factOfToolCall(tool: string, input: Record<string, unknown>): ToolCallFacts[] {
  const text = (field: unknown, max = 60): string => (typeof field === 'string' ? field.trim().slice(0, max) : '');
  switch (tool) {
    case 'lookup_order':
      return text(input.number) ? [{ key: 'order number', value: text(input.number) }] : [];
    case 'lookup_invoice':
      return text(input.number) ? [{ key: 'invoice number', value: text(input.number) }] : [];
    case 'lookup_goods_receipt':
      return text(input.number) ? [{ key: 'goods receipt number', value: text(input.number) }] : [];
    case 'lookup_product':
      return text(input.code) ? [{ key: 'SKU', value: text(input.code) }] : [];
    case 'stock_level':
    case 'stock_movement_history': {
      const facts: ToolCallFacts[] = text(input.code) ? [{ key: 'SKU', value: text(input.code) }] : [];
      return text(input.shop) ? [...facts, { key: 'shop', value: text(input.shop) }] : facts;
    }
    case 'lookup_user_permissions':
      return text(input.email, 254) ? [{ key: 'user', value: text(input.email, 254) }] : [];
    default:
      // search_help, account_facts and the hand-over call establish nothing about what the problem is about.
      return [];
  }
}

/** The kept facts: the newest per key, at most twelve, in the order they were established. */
export function mergeFacts(existing: unknown, incoming: ToolCallFacts[], now: string): ThreadFact[] {
  const prior: ThreadFact[] = Array.isArray(existing) ? existing.filter(isFact) : [];
  const kept = [...prior];
  for (const fact of incoming) {
    const key = fact.key.toLowerCase();
    const without = kept.filter((f) => f.key.toLowerCase() !== key);
    without.push({ key, value: fact.value, at: now });
    kept.length = 0;
    kept.push(...without);
  }
  return kept.slice(-MAX_FACTS);
}

const isFact = (value: unknown): value is ThreadFact =>
  typeof value === 'object' && value !== null && typeof (value as ThreadFact).key === 'string' && typeof (value as ThreadFact).value === 'string';

/** What the earlier part of the conversation established, for a fresh turn's context. */
export function contextBlock(args: { facts: ThreadFact[]; brief: string | null; escalations: number; incident?: string | null }): string {
  const lines: string[] = [];
  if (args.facts.length > 0) {
    lines.push('Facts established earlier in this conversation (use them; never re-ask for what is here):');
    lines.push(...args.facts.map((fact) => `- ${fact.key}: ${fact.value}`));
  }
  if (args.brief) lines.push(`What happened earlier in this conversation: ${args.brief}`);
  if (args.incident) {
    lines.push(`Other customers are reporting this same problem (a known issue: ${args.incident}). It is not this customer's mistake. Acknowledge it, say the team is aware, and do not send them hunting through their own settings.`);
  }
  if (args.escalations > 0) {
    lines.push(
      args.escalations === 1
        ? 'This problem has been handed to a person once before. Ask what was tried and whether it helped before escalating again.'
        : `This problem has been handed to a person ${args.escalations} times before. Do not repeat what already failed; say what is new and raise it.`,
    );
  }
  return lines.length > 0 ? `\n\nAbout this conversation:\n${lines.join('\n')}` : '';
}
