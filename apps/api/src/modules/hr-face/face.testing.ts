import type { Redis } from 'ioredis';
import { FaceGateway, FaceServiceAway, PictureNotReadable, type LiveResult, type PhoneSession } from './face-gateway';
import type { Compared } from './face-rules';

/** Stands in for Amazon: it answers what the test says. */
export class FakeFaceGateway extends FaceGateway {
  isAway = false;
  live: LiveResult = { state: 'LIVE', image: Buffer.from('a face') };
  match: Compared = 'SAME';
  /** Of a picture that is compared with itself, before it is registered. */
  isUsable = true;
  /** Photos that cannot be read. */
  isBroken: (photo: Buffer) => boolean = () => false;
  started = 0;
  compared = 0;

  async start(): Promise<PhoneSession> {
    this.answer();
    this.started += 1;
    return { sessionId: `00000000-0000-4000-8000-${String(this.started).padStart(12, '0')}`, region: 'ap-south-1', credentials: { accessKeyId: 'a', secretAccessKey: 'b', sessionToken: 'c', expiresAt: '2026-12-24T03:43:00.000Z' } };
  }

  async result(): Promise<LiveResult> {
    this.answer();
    return this.live;
  }

  /** `compared` counts only photos of check-ins. */
  async compare(registered: Buffer, photo: Buffer): Promise<Compared> {
    this.answer();
    if (registered.equals(photo)) return this.isUsable ? 'SAME' : 'NO_FACE';
    if (this.isBroken(photo)) throw new PictureNotReadable('broken');
    this.compared += 1;
    return this.match;
  }

  private answer(): void {
    if (this.isAway) throw new FaceServiceAway('away');
  }
}

/** The few commands that FaceMemory uses. Nothing in it ends by itself; `lives` holds the seconds that were asked for. */
export class FakeRedis {
  readonly kept = new Map<string, string>();
  readonly lives = new Map<string, number>();

  async incr(key: string): Promise<number> {
    const next = Number(this.kept.get(key) ?? 0) + 1;
    this.kept.set(key, String(next));
    return next;
  }

  async expire(key: string, seconds: number): Promise<number> {
    this.lives.set(key, seconds);
    return 1;
  }

  async ttl(key: string): Promise<number> {
    return this.lives.get(key) ?? -1;
  }

  async get(key: string): Promise<string | null> {
    return this.kept.get(key) ?? null;
  }

  async set(key: string, value: string, _ex: 'EX', seconds: number): Promise<'OK'> {
    this.kept.set(key, value);
    this.lives.set(key, seconds);
    return 'OK';
  }

  get asRedis(): Redis {
    return this as unknown as Redis;
  }
}
