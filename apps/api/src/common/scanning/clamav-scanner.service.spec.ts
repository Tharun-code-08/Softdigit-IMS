import { createServer, type Server } from 'node:net';
import { ClamavScannerService } from './clamav-scanner.service';

/** A stand-in clamd: reads INSTREAM chunks until the empty one, then answers as asked. */
function fakeClamd(answer: string): { server: Server; port: number } {
  const server = createServer((socket) => {
    let expected: number | null = null; // length of the chunk being read; -1 once the file is over
    let left: number | null = null; // payload bytes of it still unread
    let answered = false;
    const finish = () => {
      if (answered) return;
      answered = true;
      socket.end(Buffer.from(answer));
    };
    socket.on('data', (chunk: Buffer) => {
      let at = 0;
      while (at < chunk.length && expected !== -1) {
        if (left === null) {
          if (chunk.length - at < 4) return; // the length header split: more bytes are coming
          left = chunk.readUInt32BE(at);
          at += 4;
          expected = left;
          if (left === 0) {
            left = null; // the empty chunk ends the file: one answer follows
            expected = -1;
            continue;
          }
        }
        const take = Math.min(left, chunk.length - at);
        at += take;
        left -= take;
        if (left === 0) left = null;
      }
      finish();
    });
  });
  server.listen(0);
  return { server, port: (server.address() as { port: number }).port };
}

function serviceAt(port: number | undefined): ClamavScannerService {
  const config = {
    get: jest.fn((key: string) => (key === 'CLAMAV_HOST' && port !== undefined ? '127.0.0.1' : key === 'CLAMAV_PORT' && port !== undefined ? String(port) : undefined)),
  } as never;
  return new ClamavScannerService(config);
}

describe('ClamavScannerService', () => {
  afterEach(() => jest.restoreAllMocks());

  it('passes a file without a daemon configured, without looking at it', async () => {
    const scanner = serviceAt(undefined);
    expect(scanner.isConfigured()).toBe(false);
    await expect(scanner.scan(Buffer.from('%PDF'), 'test')).resolves.toBeUndefined();
  });

  it('passes a clean file', async () => {
    const { server, port } = fakeClamd('stream: OK\0');
    try {
      const scanner = serviceAt(port);
      expect(scanner.isConfigured()).toBe(true);
      await expect(scanner.scan(Buffer.from('clean bytes'.repeat(10_000)), 'test')).resolves.toBeUndefined();
    } finally {
      server.close();
    }
  });

  it('refuses an infected file with a clear refusal', async () => {
    const { server, port } = fakeClamd('stream: Eicar-Test-Signature FOUND\0');
    try {
      const scanner = serviceAt(port);
      await expect(scanner.scan(Buffer.from('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR'), 'test')).rejects.toMatchObject({ response: { code: 'FILE_BLOCKED' } });
    } finally {
      server.close();
    }
  });

  it('stays open when the daemon is unreachable, and logs rather than blocks', async () => {
    const scanner = serviceAt(1); // port 1: nothing listens there
    await expect(scanner.scan(Buffer.from('whatever'), 'test')).resolves.toBeUndefined();
  });
});
