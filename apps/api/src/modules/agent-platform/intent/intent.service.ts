import { Injectable } from '@nestjs/common';
import type { OutboundReply } from '../channels/channel-adapter.interface';
import { CAPABILITIES_TEXT, MAIN_BUTTONS, matchRule } from '../free-answers/rules';

export { CAPABILITIES_TEXT, MAIN_BUTTONS };

/** @deprecated alias kept for backward compat */
export const CAPABILITIES_REPLY = CAPABILITIES_TEXT;

/**
 * Button IDs that should be translated to natural-language queries and passed
 * to the AI. The AI uses real ERP tools to answer them with live data. Used when
 * no free answer covers the tap (free-answers/data-shortcuts.service.ts).
 */
export const BUTTON_ID_TO_QUERY: Record<string, string> = {
  snapshot: 'Give me a business snapshot with today\'s new orders, total revenue, low stock count, and overdue invoice count.',
  low_stock: 'Show me all items that are below their minimum stock level.',
  'low stock alert': 'Show me all items that are below their minimum stock level.',
  'revenue details': "What is my total sales revenue for today? Include number of orders.",
  revenue: "What is my total sales revenue for today? Include number of orders.",
  overdue: 'Show me overdue customer invoices — total overdue amount and which customers owe the most.',
  create_po: 'I want to create a purchase order.',
  create_so: 'I want to create a sales order.',
};

@Injectable()
export class IntentService {
  /** Returns a structured reply (with optional quick-reply buttons) or null to engage the AI. */
  match(text: string): OutboundReply | null {
    if (!text.trim()) return { body: CAPABILITIES_TEXT, buttons: MAIN_BUTTONS };
    return matchRule(text)?.reply ?? null;
  }

  /**
   * Translate a button ID to a natural-language query the AI can handle.
   * Returns the original text unchanged if it's not a known button ID.
   */
  resolveButtonId(text: string): string {
    return BUTTON_ID_TO_QUERY[text.trim().toLowerCase().replace(/^[📦💰]\s*/u, '')] ?? text;
  }
}
