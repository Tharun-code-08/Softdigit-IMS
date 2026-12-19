import { BedrockRuntimeClient, InvokeModelCommand } from '@aws-sdk/client-bedrock-runtime';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export const EMBEDDING_DIMENSIONS = 256;
const DEFAULT_MODEL = 'amazon.titan-embed-text-v2:0';
/** A question waits this long before the model is asked anyway: matching is a saving, not a step. */
const TIMEOUT_MS = 800;
const REMEMBERED = 200;

/**
 * Turns a short text into a unit vector, so two ways of asking one thing can be told to be close. Amazon Titan Text
 * Embeddings V2 on Bedrock (the server's IAM role needs bedrock:InvokeModel on it), at a tiny fraction of the cost of
 * an answer. Without a Bedrock region, with AI_ANSWER_EMBEDDINGS=false, or when the call fails, there is no vector and
 * only word-for-word repeats match.
 */
@Injectable()
export class EmbeddingService {
  private readonly logger = new Logger(EmbeddingService.name);
  private client: BedrockRuntimeClient | null = null;
  /** A question is looked up before the model and kept after it: it is embedded once. */
  private readonly recent = new Map<string, Float32Array>();

  constructor(private readonly config: ConfigService) {}

  private region(): string {
    return this.config.get<string>('BEDROCK_REGION')?.trim() || this.config.get<string>('AWS_REGION')?.trim() || '';
  }

  private model(): string {
    return this.config.get<string>('AI_EMBEDDING_MODEL')?.trim() || DEFAULT_MODEL;
  }

  /** The embedding identity in a cache context. The model id carries its provider version (for example, Titan v2). */
  context(): { model: string; dimensions: number; normalize: boolean; enabled: boolean } {
    return {
      model: this.model(),
      dimensions: EMBEDDING_DIMENSIONS,
      normalize: true,
      enabled: Boolean(this.region()) && String(this.config.get('AI_ANSWER_EMBEDDINGS') ?? '') !== 'false',
    };
  }

  async embed(text: string): Promise<Float32Array | null> {
    const region = this.region();
    if (!region || String(this.config.get('AI_ANSWER_EMBEDDINGS') ?? '') === 'false') return null;
    const known = this.recent.get(text);
    if (known) return known;
    try {
      this.client ??= new BedrockRuntimeClient({ region, maxAttempts: 1 });
      const response = await this.client.send(
        new InvokeModelCommand({
          modelId: this.model(),
          contentType: 'application/json',
          accept: 'application/json',
          body: JSON.stringify({ inputText: text, dimensions: EMBEDDING_DIMENSIONS, normalize: true }),
        }),
        { abortSignal: AbortSignal.timeout(TIMEOUT_MS) },
      );
      const vector = (JSON.parse(new TextDecoder().decode(response.body)) as { embedding?: number[] }).embedding;
      if (vector?.length !== EMBEDDING_DIMENSIONS) return null;
      const out = Float32Array.from(vector);
      if (this.recent.size >= REMEMBERED) this.recent.delete(this.recent.keys().next().value!);
      this.recent.set(text, out);
      return out;
    } catch (err) {
      this.logger.warn(`Could not embed a question: ${(err as Error).message}`);
      return null;
    }
  }
}

export const toBytes = (vector: Float32Array): Uint8Array<ArrayBuffer> => new Uint8Array(new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength));

const floats = (v: Uint8Array | Float32Array) => (v instanceof Float32Array ? v : new Float32Array(new Uint8Array(v).buffer));

/** Cosine similarity of two unit vectors kept as bytes or floats; 0 when either is missing or a different size. */
export function similarity(a: Uint8Array | Float32Array | null | undefined, b: Uint8Array | Float32Array | null | undefined): number {
  if (!a || !b) return 0;
  const x = floats(a);
  const y = floats(b);
  if (x.length !== y.length) return 0;
  let sum = 0;
  for (let i = 0; i < x.length; i += 1) sum += x[i]! * y[i]!;
  return sum;
}
