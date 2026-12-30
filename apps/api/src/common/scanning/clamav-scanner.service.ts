import { BadRequestException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { connect, type Socket } from 'node:net';

/** How long one file's scan may take; uploads are not held hostage by a slow daemon. */
const SCAN_TIMEOUT_MS = 10_000;
/** INSTREAM chunks larger than this are refused by clamd; 32 KB is a safe, quick size. */
const CHUNK_BYTES = 32 * 1024;

/**
 * A virus scan of uploads with a ClamAV daemon (clamd), when `CLAMAV_HOST` is set. Nothing is
 * scanned — and nothing is ever blocked by this class — when no daemon is configured, so the
 * feature is switched on per deployment, not per code. A daemon that is down is fail-open with a
 * logged warning: blocking every upload because the scanner is not reachable costs the person more
 * than it protects them.
 *
 * One file at a time over the INSTREAM protocol: `zINSTREAM\0`, length-prefixed chunks, a final
 * empty chunk, and then either `stream: OK` or `stream: <name> FOUND`.
 */
@Injectable()
export class ClamavScannerService {
  private readonly logger = new Logger(ClamavScannerService.name);

  constructor(private readonly config: ConfigService) {}

  /** Whether a scan would actually run here (set CLAMAV_HOST, optionally CLAMAV_PORT, default 3310). */
  isConfigured(): boolean {
    return Boolean(this.config.get<string>('CLAMAV_HOST')?.trim());
  }

  /** Throws when the daemon says the file is infected; passes clean files and an unreachable daemon. */
  async scan(buffer: Buffer, label: string): Promise<void> {
    const host = this.config.get<string>('CLAMAV_HOST')?.trim();
    if (!host) return;
    const port = Number(this.config.get<string>('CLAMAV_PORT') ?? 3310) || 3310;

    let verdict: string;
    try {
      verdict = await this.scanOnce(host, port, buffer);
    } catch (err) {
      this.logger.warn(`${label} was not scanned (clamd unreachable): ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    if (verdict !== 'OK') throw new BadRequestException({ code: 'FILE_BLOCKED', message: 'That file looks infected and was not accepted.' });
  }

  /**
   * For files of people who are not signed in: taken only when a scanner looked at them. No daemon, or one that does
   * not answer, refuses the file.
   */
  async scanOrRefuse(buffer: Buffer, label: string): Promise<void> {
    const host = this.config.get<string>('CLAMAV_HOST')?.trim();
    const verdict = host ? await this.scanOnce(host, Number(this.config.get<string>('CLAMAV_PORT') ?? 3310) || 3310, buffer).catch((err: unknown) => {
      this.logger.warn(`${label} was not scanned (clamd unreachable): ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }) : null;
    if (verdict === null) throw new ServiceUnavailableException('Files cannot be checked at the moment.');
    if (verdict !== 'OK') throw new BadRequestException({ code: 'FILE_BLOCKED', message: 'That file looks infected and was not accepted.' });
  }

  /** Every file of an upload, scanned together (each on its own connection). */
  async scanMany(buffers: readonly Buffer[], label: string): Promise<void> {
    await Promise.all(buffers.map((buffer, i) => this.scan(buffer, `${label} #${i + 1}`)));
  }

  private async scanOnce(host: string, port: number, buffer: Buffer): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const socket: Socket = connect({ host, port });
      let received = Buffer.alloc(0);

      socket.setTimeout(SCAN_TIMEOUT_MS, () => {
        socket.destroy();
        reject(new Error(`clamd timed out after ${SCAN_TIMEOUT_MS} ms`));
      });
      socket.once('error', (err) => {
        socket.destroy();
        reject(err);
      });

      socket.on('connect', () => {
        socket.write('zINSTREAM\0');
        // The whole file is already in memory (uploads come through multer), so the chunking is
        // plain arithmetic; Node's socket buffers whatever the daemon is slower to take.
        let offset = 0;
        while (offset < buffer.length) {
          const part = buffer.subarray(offset, Math.min(offset + CHUNK_BYTES, buffer.length));
          offset += part.length;
          const size = Buffer.alloc(4);
          size.writeUInt32BE(part.length, 0);
          socket.write(size);
          socket.write(part);
        }
        socket.write(Buffer.from([0, 0, 0, 0]));
      });

      socket.on('data', (data: Buffer) => {
        received = Buffer.concat([received, data]);
        const text = received.toString('utf8');
        if (!text.includes('\0')) return;
        socket.destroy();
        const answer = text.split('\0')[0]!.trim();
        if (answer.startsWith('stream: ')) resolve(answer.slice('stream: '.length));
        else reject(new Error(`clamd answered oddly: ${answer.slice(0, 120)}`));
      });
    });
  }
}
