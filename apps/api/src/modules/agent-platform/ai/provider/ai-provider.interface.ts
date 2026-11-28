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
};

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
  isConfigured(): boolean;
  runConversation(request: AiConversationRequest): Promise<AiConversationResult>;
}
