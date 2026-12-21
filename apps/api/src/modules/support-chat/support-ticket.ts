/**
 * The escalation context packet's pure parts: the human-readable ticket reference and the shaping of what the bot
 * learned into the compact record an agent reads first. Everything here is trimming and structuring only; the database
 * write and the routing live in the store and the routing service.
 */

/** SUP-<seq>, shown to the customer and in the inbox; seq comes from the escalation row. */
export const ticketRefOf = (seq: number): string => `SUP-${seq}`;

/** One diagnostic tool call, kept for the agent: what was asked, whether it worked, and the useful part of the result. */
export type ToolTraceEntry = { tool: string; input: string; ok: boolean; result: string; at: string };

const clip = (text: string, max: number): string => {
  const trimmed = text.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed;
};

/** A tool result is trimmed to what helps a person: full results stay in the transcript of the conversation. */
export function toTraceEntry(tool: string, input: unknown, result: string, ok: boolean, at = new Date().toISOString()): ToolTraceEntry {
  return {
    tool,
    input: clip(typeof input === 'string' ? input : JSON.stringify(input ?? {}), 200),
    ok,
    result: clip(result, 400),
    at,
  };
}

/** The escalate tool's own note: the identifiers and facts the chat established (SKU, PO number, shop…). */
export function contextOf(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const clipped = clip(raw, 600);
  return clipped || null;
}

/** The environment block: account facts first, the bot's gathered context under it. JSON-safe by construction. */
export type JsonScalar = string | number | boolean | null;
export function environmentOf(facts: Record<string, JsonScalar>, context: string | null): Record<string, JsonScalar> {
  return context ? { ...facts, context } : facts;
}

/**
 * The AI-written summary for the agent. Returned text is clipped and never shown to the customer; when no summary could
 * be written, the reason stands in, so the packet always has a first line.
 */
export function agentSummary(text: string | null, fallbackReason: string): string {
  return text ? clip(text, 900) : `No AI summary (the bot reported: ${clip(fallbackReason, 300)})`;
}
