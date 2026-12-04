/**
 * Provider-agnostic AI contract. The orchestrator, tool registry, and
 * conversation core depend only on these types — an OpenAI/Gemini/Anthropic
 * provider slots in later without touching them. The provider owns the
 * agentic tool loop internally (message/wire formats are provider-specific);
 * tool execution is delegated back through `executeTool`.
 */

export type AiRole = 'intent' | 'reasoning' | 'escalation';

export type AiToolDef = {
  name: string;
  description: string;
  /** JSON Schema for the tool input. */
  inputSchema: Record<string, unknown>;
};

export type AiToolCall = {
  id: string;
  name: string;
  input: Record<string, unknown>;
};

export type AiToolResult = {
  content: string;
  isError?: boolean;
};

/** A photo or PDF the user attached, sent with their message (AI-3). */
export type AiAttachment = {
  kind: 'image' | 'pdf';
  mediaType: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif' | 'application/pdf';
  /** Base64, no line breaks. */
  data: string;
  name: string;
};

export type AiHistoryTurn = {
  role: 'user' | 'assistant';
  text: string;
};

export type AiConversationRequest = {
  model: string;
  system: string;
  maxTokens: number;
  /** Prior turns, oldest first. The provider normalizes role alternation. */
  history: AiHistoryTurn[];
  userMessage: string;
  tools: AiToolDef[];
  executeTool: (call: AiToolCall) => Promise<AiToolResult>;
  maxToolRounds: number;
  /**
   * Operator rules restated after the user's message. Providers with an operator
   * channel (a system message inside the conversation) send it there, so it outranks
   * the user's text and tool results; others add it to the end of the system prompt.
   */
  operatorNote?: string;
  /** Photos and PDFs sent with the user's message; only to providers with `supportsAttachments`. */
  attachments?: AiAttachment[];
  /**
   * Called after every provider call that returned (each tool round, and a failed main provider's calls before a
   * backup takes over), so each is billed even when a later one fails. It may throw `TurnBudgetExceeded` to stop the
   * turn: the provider must let that error through.
   */
  onUsage?: (usage: AiCallUsage) => void;
};

/** What one provider call used. `inputTokens` is the uncached remainder only; cache tokens are counted apart. */
export type AiCallUsage = {
  model: string;
  provider: string;
  /** 1 for the main provider, 2 for the backup that took over the turn. */
  attempt: number;
  /** The tool round this call opened (0 = the first call of the turn). */
  round: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWrite5mTokens: number;
  cacheWrite1hTokens: number;
  /** Token counts are guesses (the provider sent none). */
  estimated: boolean;
};

/** Thrown from `onUsage` when a turn has spent what the user's allowance leaves: the turn stops, and is not retried. */
export class TurnBudgetExceeded extends Error {
  constructor() {
    super('This turn has used the rest of the AI allowance');
    this.name = 'TurnBudgetExceeded';
  }
}

export type AiConversationResult = {
  text: string;
  usage: { inputTokens: number; outputTokens: number };
  toolCallCount: number;
  toolErrorCount: number;
  toolRounds: number;
  stopReason: string | null;
  /** The model that answered, when it is not the one asked for (a backup provider took the turn). */
  model?: string;
};

export interface AiProvider {
  readonly name: string;
  /** Can read photos and PDFs (`request.attachments`). */
  readonly supportsAttachments?: boolean;
  isConfigured(): boolean;
  runConversation(request: AiConversationRequest): Promise<AiConversationResult>;
}
