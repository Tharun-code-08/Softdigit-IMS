import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MAX_RAW_BYTES } from './mail-inbound.rules';

/**
 * Where Amazon SES leaves received mail: one object per message in a private S3 bucket
 * (MAIL_INBOUND_BUCKET). This reads it with a read-only key of its own
 * (MAIL_INBOUND_ACCESS_KEY_ID / MAIL_INBOUND_SECRET_ACCESS_KEY), not the storage keys.
 */
@Injectable()
export class MailInboundStore {
  private client: S3Client | null = null;

  constructor(private readonly config: ConfigService) {}

  private read(key: string): string {
    return String(this.config.get<string>(key) ?? process.env[key] ?? '').trim();
  }

  /** The bucket received mail is read from; null when receiving is not set up. */
  bucket(): string | null {
    return this.read('MAIL_INBOUND_BUCKET') || null;
  }

  private s3(): S3Client {
    if (this.client) return this.client;
    const accessKeyId = this.read('MAIL_INBOUND_ACCESS_KEY_ID');
    const secretAccessKey = this.read('MAIL_INBOUND_SECRET_ACCESS_KEY');
    this.client = new S3Client({
      region: this.read('MAIL_INBOUND_REGION') || 'ap-south-1',
      ...(accessKeyId && secretAccessKey ? { credentials: { accessKeyId, secretAccessKey } } : {}),
    });
    return this.client;
  }

  /** The original message. Replaced in tests. Refuses anything over MAX_RAW_BYTES before downloading it. */
  fetch: (bucket: string, key: string) => Promise<Buffer> = async (bucket, key) => {
    const object = await this.s3().send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    if ((object.ContentLength ?? 0) > MAX_RAW_BYTES) throw new MailTooLargeError(object.ContentLength ?? 0);
    if (!object.Body) throw new Error('Received mail object has no body');
    return Buffer.from(await object.Body.transformToByteArray());
  };
}

/** Not worth retrying: the message is larger than is ever read. */
export class MailTooLargeError extends Error {
  constructor(bytes: number) {
    super(`Received mail is too large to read (${bytes} bytes)`);
  }
}
