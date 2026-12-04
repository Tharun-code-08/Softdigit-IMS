/**
 * Reading a streamed chat-completions response (`stream: true`) from an OpenAI-compatible provider: DeepSeek,
 * Fireworks, OpenAI, Amazon Bedrock's compatible endpoint. Server-sent events, one JSON chunk per `data:` line, ending
 * with `data: [DONE]`.
 *
 * Network chunks split anywhere: in the middle of a line, and in the middle of a multi-byte character. Lines are
 * joined across chunks, and bytes are decoded with a streaming decoder so a split character is not garbled.
 */

export type StreamedToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } };

export type StreamedCompletion = {
  content: string;
  toolCalls: StreamedToolCall[];
  finishReason: string | null;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
};

type Chunk = {
  choices?: Array<{
    delta?: {
      content?: string | null;
      tool_calls?: Array<{ index?: number; id?: string; function?: { name?: string; arguments?: string } }>;
    };
    finish_reason?: string | null;
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
  error?: { message?: string };
};

/** Splits server-sent event text into the payloads of complete `data:` lines, keeping a partial line for later. */
export class SseLines {
  private pending = '';

  push(text: string): string[] {
    this.pending += text;
    const lines = this.pending.split(/\r?\n/);
    this.pending = lines.pop() ?? '';
    return lines.filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim());
  }

  /** What is left when the stream ends (a last line without a newline). */
  end(): string[] {
    const rest = this.pending;
    this.pending = '';
    return rest.startsWith('data:') ? [rest.slice(5).trim()] : [];
  }
}

/** Adds one chunk to the completion so far. Tool calls arrive in pieces, matched by their index. */
export function applyChunk(state: StreamedCompletion, chunk: Chunk, onText?: (delta: string) => void): void {
  if (chunk.error) throw new Error(`AI provider stream failed: ${chunk.error.message ?? 'unknown error'}`);
  if (chunk.usage) state.usage = chunk.usage;
  const choice = chunk.choices?.[0];
  if (!choice) return;
  const text = choice.delta?.content;
  if (text) {
    state.content += text;
    onText?.(text);
  }
  for (const piece of choice.delta?.tool_calls ?? []) {
    const index = piece.index ?? 0;
    const call = (state.toolCalls[index] ??= { id: '', type: 'function', function: { name: '', arguments: '' } });
    if (piece.id) call.id = piece.id;
    if (piece.function?.name) call.function.name += piece.function.name;
    if (piece.function?.arguments) call.function.arguments += piece.function.arguments;
  }
  if (choice.finish_reason) state.finishReason = choice.finish_reason;
}

/** Reads the whole stream, sending text through `onText` as it arrives. `state` is filled as it goes (for a stopped stream). */
export async function readCompletionStream(
  body: AsyncIterable<Uint8Array>,
  onText: (delta: string) => void,
  state: StreamedCompletion = { content: '', toolCalls: [], finishReason: null },
): Promise<StreamedCompletion> {
  const decoder = new TextDecoder('utf-8');
  const lines = new SseLines();
  const take = (payloads: string[]): boolean => {
    for (const payload of payloads) {
      if (!payload) continue;
      if (payload === '[DONE]') return true;
      applyChunk(state, JSON.parse(payload) as Chunk, onText);
    }
    return false;
  };
  for await (const bytes of body) {
    if (take(lines.push(decoder.decode(bytes, { stream: true })))) return finish(state);
  }
  take([...lines.push(decoder.decode()), ...lines.end()]);
  return finish(state);
}

function finish(state: StreamedCompletion): StreamedCompletion {
  // Indexes can skip (a provider numbering from 1): keep the calls that arrived.
  state.toolCalls = state.toolCalls.filter(Boolean);
  return state;
}
