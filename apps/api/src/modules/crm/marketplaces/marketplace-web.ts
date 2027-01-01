import { Injectable } from '@nestjs/common';
import { MarketplaceRefusal, type Answer } from './connector';

const TIMEOUT_MS = 20_000;
/** A week of a busy seller is a few MB. */
const MOST_BYTES = 20 * 1024 * 1024;

/**
 * Asks a marketplace. The address is a constant of its connector and it is never sent on to another one, because the
 * shop's key stands in it. For the same reason nothing of a failed request is passed on or logged.
 */
@Injectable()
export class MarketplaceWeb {
  async ask(address: string, query: Record<string, string>): Promise<Answer> {
    const url = new URL(address);
    for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
    try {
      const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: 'application/json' } });
      return { status: response.status, text: await read(response) };
    } catch {
      throw new MarketplaceRefusal('DOWN');
    }
  }
}

async function read(response: Response): Promise<string> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of (response.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
    size += part.byteLength;
    if (size > MOST_BYTES) throw new Error('Too long an answer');
    parts.push(Buffer.from(part));
  }
  return Buffer.concat(parts).toString('utf8');
}
