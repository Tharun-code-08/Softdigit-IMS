import { CompareFacesCommand, CreateFaceLivenessSessionCommand, GetFaceLivenessSessionResultsCommand, RekognitionClient, type BoundingBox } from '@aws-sdk/client-rekognition';
import { AssumeRoleCommand, STSClient } from '@aws-sdk/client-sts';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { within } from '../../common/private-files/turns';
import { FaceGateway, FaceServiceAway, PictureNotReadable, type LiveResult, type PhoneSession } from './face-gateway';
import { levelsOf, type Compared } from './face-rules';

/** The shortest time that Amazon gives. */
const CREDENTIALS_SECONDS = 15 * 60;
const ONLY_THE_CHECK = JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: 'rekognition:StartFaceLivenessSession', Resource: '*' }] });
/** Somebody stands at the door and waits. */
const PATIENCE = { maxAttempts: 2, requestHandler: { connectionTimeout: 2_000, requestTimeout: 6_000, socketTimeout: 6_000, throwOnRequestTimeout: true } };
/** For one question with all its tries, whatever hangs on the way. */
const ANSWERS_WITHIN = 15_000;
const NOT_READABLE = new Set(['InvalidImageFormatException', 'ImageTooLargeException']);

const nameOf = (error: unknown): string => (error instanceof Error ? error.name : 'unknown');
const area = (box: BoundingBox | undefined): number => (box?.Width ?? 0) * (box?.Height ?? 0);

/** Amazon Rekognition, with the server's own role. Nothing is kept there: no collection, no bucket. Only the name of an error is logged. */
@Injectable()
export class AwsFaceGateway extends FaceGateway {
  private readonly logger = new Logger(AwsFaceGateway.name);
  private faces?: RekognitionClient;
  private keys?: STSClient;

  constructor(private readonly config: ConfigService) {
    super();
  }

  protected rekognition(): Pick<RekognitionClient, 'send'> {
    return (this.faces ??= new RekognitionClient({ region: this.region, ...PATIENCE }));
  }

  protected sts(): Pick<STSClient, 'send'> {
    return (this.keys ??= new STSClient({ region: this.region, ...PATIENCE }));
  }

  private get region(): string {
    return this.read('HR_FACE_REGION') || 'ap-south-1';
  }

  private read(name: string): string {
    return String(this.config.get<string>(name) ?? '').trim();
  }

  private get levels() {
    return levelsOf((name) => this.read(name));
  }

  start(): Promise<PhoneSession> {
    return this.ask('start', async () => {
      const role = this.read('HR_FACE_PHONE_ROLE_ARN');
      if (!role) throw new FaceServiceAway('HR_FACE_PHONE_ROLE_ARN is not set');
      // The name of the session stands in Amazon's logs, so it says nothing about the person.
      const { Credentials: keys } = await this.sts().send(new AssumeRoleCommand({ RoleArn: role, RoleSessionName: `face-${randomUUID()}`, DurationSeconds: CREDENTIALS_SECONDS, Policy: ONLY_THE_CHECK }));
      const { SessionId } = await this.rekognition().send(new CreateFaceLivenessSessionCommand({
        ClientRequestToken: randomUUID(), Settings: { AuditImagesLimit: 0, ChallengePreferences: [{ Type: 'FaceMovementChallenge' }] },
      }));
      if (!SessionId || !keys?.AccessKeyId || !keys.SecretAccessKey || !keys.SessionToken || !keys.Expiration) throw new FaceServiceAway('Incomplete answer');
      return { sessionId: SessionId, region: this.region, credentials: { accessKeyId: keys.AccessKeyId, secretAccessKey: keys.SecretAccessKey, sessionToken: keys.SessionToken, expiresAt: keys.Expiration.toISOString() } };
    });
  }

  result(sessionId: string): Promise<LiveResult> {
    return this.ask('result', async () => {
      try {
        const { Status, Confidence, ReferenceImage } = await this.rekognition().send(new GetFaceLivenessSessionResultsCommand({ SessionId: sessionId }));
        if (Status === 'FAILED') return { state: 'NOT_LIVE' };
        if (Status !== 'SUCCEEDED') return { state: 'NOT_FINISHED' };
        const image = ReferenceImage?.Bytes;
        return image?.length && (Confidence ?? 0) >= this.levels.live ? { state: 'LIVE', image: Buffer.from(image) } : { state: 'NOT_LIVE' };
      } catch (error) {
        // Amazon forgets a session a few minutes after it began.
        if (nameOf(error) === 'SessionNotFoundException') return { state: 'NOT_FINISHED' };
        throw error;
      }
    });
  }

  compare(registered: Buffer, photo: Buffer): Promise<Compared> {
    return this.ask('compare', async () => {
      try {
        const { FaceMatches = [], UnmatchedFaces = [] } = await this.rekognition().send(new CompareFacesCommand({ SourceImage: { Bytes: registered }, TargetImage: { Bytes: photo }, SimilarityThreshold: this.levels.alike }));
        const largest = (boxes: (BoundingBox | undefined)[]) => Math.max(0, ...boxes.map(area));
        if (!FaceMatches.length) return UnmatchedFaces.length ? 'DIFFERENT' : 'NO_FACE';
        return largest(FaceMatches.map(({ Face }) => Face?.BoundingBox)) >= largest(UnmatchedFaces.map(({ BoundingBox: box }) => box)) ? 'SAME' : 'DIFFERENT';
      } catch (error) {
        // Amazon's word for a picture without a face. The registered one was compared with itself before it was kept.
        if (nameOf(error) === 'InvalidParameterException') return 'NO_FACE';
        if (NOT_READABLE.has(nameOf(error))) throw new PictureNotReadable(nameOf(error));
        throw error;
      }
    });
  }

  private async ask<T>(what: string, work: () => Promise<T>): Promise<T> {
    try {
      return await within(ANSWERS_WITHIN, work());
    } catch (error) {
      this.logger.warn(`Face check, ${what}: ${error instanceof FaceServiceAway ? error.message : nameOf(error)}`);
      throw error instanceof FaceServiceAway || error instanceof PictureNotReadable ? error : new FaceServiceAway(nameOf(error));
    }
  }
}
