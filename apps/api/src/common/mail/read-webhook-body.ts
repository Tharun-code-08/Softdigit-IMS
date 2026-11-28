import { PayloadTooLargeException, type RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';

const MAX_BODY_BYTES = 512 * 1024;

/**
 * A webhook's request body as text (or the parsed object, when a body parser already read it).
 * Amazon SNS posts JSON with a text/plain content type, which the JSON body parser leaves
 * unread, so the stream is read here, up to MAX_BODY_BYTES.
 */
export async function readWebhookBody(req: RawBodyRequest<Request>): Promise<unknown> {
  if (req.rawBody?.length) return req.rawBody.toString('utf8');
  if (typeof req.body === 'string' && req.body) return req.body;
  if (req.body && typeof req.body === 'object' && Object.keys(req.body as object).length) return req.body;
  if (req.readableEnded) return '';
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    size += buffer.length;
    if (size > MAX_BODY_BYTES) throw new PayloadTooLargeException();
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}
