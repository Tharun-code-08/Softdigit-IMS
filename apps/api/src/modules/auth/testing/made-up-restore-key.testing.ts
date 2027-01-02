import { createHash, generateKeyPairSync, randomBytes, sign } from 'crypto';

/** A made-up certificate of the phone app, as Play Console shows one, and the name Android gives to an app signed with it. */
export const MADE_UP_CERTIFICATE = Array.from({ length: 32 }, (_, i) => (i * 7 + 1).toString(16).padStart(2, '0').toUpperCase()).join(':');
export const MADE_UP_ORIGIN = `android:apk-key-hash:${Buffer.from(MADE_UP_CERTIFICATE.replaceAll(':', ''), 'hex').toString('base64url')}`;

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest();

/** As much CBOR as an answer needs. */
function cbor(value: string | number | Buffer | Map<string | number, unknown>): Buffer {
  const head = (kind: number, size: number) => {
    if (size < 24) return Buffer.from([(kind << 5) | size]);
    return size < 256 ? Buffer.from([(kind << 5) | 24, size]) : Buffer.from([(kind << 5) | 25, size >> 8, size & 255]);
  };
  if (typeof value === 'number') return value < 0 ? head(1, -1 - value) : head(0, value);
  if (typeof value === 'string') return Buffer.concat([head(3, Buffer.byteLength(value)), Buffer.from(value, 'utf8')]);
  if (Buffer.isBuffer(value)) return Buffer.concat([head(2, value.length), value]);
  const fields = [...value].flatMap(([key, inside]) => [cbor(key), cbor(inside as Parameters<typeof cbor>[0])]);
  return Buffer.concat([head(5, value.size), ...fields]);
}

/** What Android says about its keys: somebody was there (1), nobody was checked, it may be backed up (8), and when it is made, the key itself (64). */
const USED = 0x09;
const MADE = 0x49;

type Questions = { challenge: string };
/** What is wrong with an answer, in a test that it is refused. */
type Instead = { origin?: string; service?: string; userHandle?: string; type?: string };

/** A phone's restore key that answers like Android's Credential Manager. The real one is made and carried over by Google Play services. */
export class MadeUpRestoreKey {
  private readonly pair = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  readonly id = randomBytes(32).toString('base64url');
  private userHandle = '';
  private service = '';

  private clientData(type: string, challenge: string, origin: string): Buffer {
    return Buffer.from(JSON.stringify({ type, challenge, origin, androidPackageName: 'com.example.app' }), 'utf8');
  }

  private about(service: string, flags: number): Buffer {
    return Buffer.concat([sha256(service), Buffer.from([flags]), Buffer.alloc(4)]);
  }

  /** The answer to POST /auth/mobile/restore-key/options. */
  make({ challenge, rp, user }: Questions & { rp: { id: string }; user: { id: string } }, instead: Instead = {}) {
    this.userHandle = user.id;
    this.service = rp.id;
    const { x, y } = this.pair.publicKey.export({ format: 'jwk' });
    const publicKey = new Map<string | number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(x!, 'base64url')], [-3, Buffer.from(y!, 'base64url')]]);
    const id = Buffer.from(this.id, 'base64url');
    const authData = Buffer.concat([this.about(instead.service ?? rp.id, MADE), Buffer.alloc(16), Buffer.from([id.length >> 8, id.length & 255]), id, cbor(publicKey)]);
    const attestation = new Map<string | number, unknown>([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]);
    return {
      id: this.id,
      rawId: this.id,
      type: 'public-key',
      authenticatorAttachment: 'platform',
      clientExtensionResults: {},
      response: {
        clientDataJSON: this.clientData(instead.type ?? 'webauthn.create', challenge, instead.origin ?? MADE_UP_ORIGIN).toString('base64url'),
        attestationObject: cbor(attestation).toString('base64url'),
        transports: ['internal', 'hybrid'],
      },
    };
  }

  /** The answer to POST /auth/mobile/restore/start, on the phone the key was carried to. */
  use({ challenge }: Questions, instead: Instead = {}) {
    const clientData = this.clientData(instead.type ?? 'webauthn.get', challenge, instead.origin ?? MADE_UP_ORIGIN);
    const authData = this.about(instead.service ?? this.service, USED);
    return {
      id: this.id,
      rawId: this.id,
      type: 'public-key',
      authenticatorAttachment: 'platform',
      clientExtensionResults: {},
      response: {
        clientDataJSON: clientData.toString('base64url'),
        authenticatorData: authData.toString('base64url'),
        signature: sign('sha256', Buffer.concat([authData, sha256(clientData)]), this.pair.privateKey).toString('base64url'),
        userHandle: instead.userHandle ?? this.userHandle,
      },
    };
  }
}
