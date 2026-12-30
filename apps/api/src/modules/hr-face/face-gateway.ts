import type { Compared } from './face-rules';

/** What the phone needs to hold the check with Amazon by itself. */
export type PhoneSession = { sessionId: string; region: string; credentials: { accessKeyId: string; secretAccessKey: string; sessionToken: string; expiresAt: string } };
export type LiveResult = { state: 'NOT_FINISHED' | 'NOT_LIVE' } | { state: 'LIVE'; image: Buffer };

/** The service did not answer, or not with what was asked for. */
export class FaceServiceAway extends Error {}

/** The service answered that it cannot read one of the pictures. To ask again changes nothing. */
export class PictureNotReadable extends Error {}

/** Everything the server asks of the service that knows faces. Tests put a fake in its place. */
export abstract class FaceGateway {
  abstract start(): Promise<PhoneSession>;
  abstract result(sessionId: string): Promise<LiveResult>;
  /** Whether the largest face of the photo is that of the registered picture. Throws PictureNotReadable. */
  abstract compare(registered: Buffer, photo: Buffer): Promise<Compared>;
}
