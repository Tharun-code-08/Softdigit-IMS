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
  /**
   * The first call of this turn has to be a tool call, not words. Later calls are free. A provider may ignore it (the Claude and
   * Converse ones do: a model that thinks refuses it), and one whose model refuses it answers as if it had not been asked.
   */
  mustUseTool?: boolean;
  /** Photos and PDFs sent with the user's message; only to providers with `supportsAttachments`. */
  attachments?: AiAttachment[];
  /**
   * Called after every provider call that returned (each tool round, and a failed main provider's calls before a
   * backup takes over), so each is billed even when a later one fails. It may throw `TurnBudgetExceeded` to stop the
   * turn: the provider must let that error through.
   */
  onUsage?: (usage: AiCallUsage) => void;
  /**
   * Streaming (Assistant v2). Given `onText`, a provider with `supportsStreaming` streams each call and sends text as it
   * arrives; without it, or on a provider that cannot stream, nothing changes (WhatsApp, summaries).
   */
  onText?: (delta: string) => void;
  /** A call ended in tool calls: the text it streamed is not the reply. Tool names only, never their input. */
  onRoundEnd?: (round: { toolNames: string[] }) => void;
  /** Text already streamed is void (a backup provider is starting the turn again). */
  onReset?: () => void;
  /** Stops the turn: in-flight provider calls are aborted, and no new tool or call starts. */
  signal?: AbortSignal;
  /**
   * Forces the reply into this JSON Schema (Claude structured outputs: the text is one JSON document that matches it).
   * For one-shot reading and extraction calls with no tools; only on providers that support it (the Claude ones).
   */
  responseSchema?: Record<string, unknown>;
  /** Thinking effort for this call, over the provider's own setting (AI_EFFORT). */
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  /** Time allowed for each call to the provider, over the provider's own setting (a photo read takes longer than a question). */
  timeoutMs?: number;
};

/** The error a stopped turn ends with. */
export function turnAborted(): Error {
  const error = new Error('The turn was stopped');
  error.name = 'AbortError';
  return error;
}

/** Whether an error is a stop (ours, fetch's, or the Anthropic SDK's) rather than a failure. */
export function isAbort(error: unknown): boolean {
  return error instanceof Error && (error.name === 'AbortError' || error.name === 'APIUserAbortError');
}

/** What the person is told about a PDF when the model in use takes none: waiting does not help, a photo does. */
export const PDFS_NOT_READ = 'PDFs cannot be read right now. Take a photo of the page.';

/**
 * Whether the provider refuses the model itself: it has been ended, its name is not known, or this server has no right to
 * it. Every call then fails until the settings change, so it is not tried again. AWS's client names the error, the Claude
 * one gives its status.
 */
export function modelRefused(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === 'ResourceNotFoundException' || error.name === 'AccessDeniedException') return true;
  if (error.name === 'ValidationException') return /model identifier is invalid/i.test(error.message);
  const { status } = error as { status?: unknown };
  return status === 403 || status === 404;
}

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
  /** Photos or PDFs this call read; set by the caller of a reading call, for the usage row. */
  documents?: number;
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
  /** Whether this model takes PDFs, and not photos only. Left out: every model of the provider does. */
  readsPdfs?(model: string): boolean;
  /** Streams text through `request.onText`. */
  readonly supportsStreaming?: boolean;
  isConfigured(): boolean;
  runConversation(request: AiConversationRequest): Promise<AiConversationResult>;
}
