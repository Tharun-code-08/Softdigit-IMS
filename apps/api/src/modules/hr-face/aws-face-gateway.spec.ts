import type { ConfigService } from '@nestjs/config';
import { AwsFaceGateway } from './aws-face-gateway';
import { FaceServiceAway, PictureNotReadable } from './face-gateway';

type Sent = { name: string; input: Record<string, unknown> };
const ROLE = 'arn:aws:iam::000000000000:role/phones';
const KEYS = { AccessKeyId: 'a', SecretAccessKey: 'b', SessionToken: 'c', Expiration: new Date('2026-12-24T03:43:00Z') };
const box = (side: number) => ({ BoundingBox: { Width: side, Height: side } });
const named = (name: string) => Object.assign(new Error('secret details'), { name });

/** The real gateway, with somebody else at the other end. */
function gateway(answer: (sent: Sent) => unknown, env: Record<string, string> = { HR_FACE_PHONE_ROLE_ARN: ROLE }) {
  const sent: Sent[] = [];
  const client = { send: async (command: { constructor: { name: string }; input: Record<string, unknown> }) => {
    sent.push({ name: command.constructor.name, input: command.input });
    const found = answer(sent.at(-1)!);
    if (found instanceof Error) throw found;
    return found;
  } };
  class Tested extends AwsFaceGateway {
    protected override rekognition() {
      return client as never;
    }

    protected override sts() {
      return client as never;
    }
  }
  return { faces: new Tested({ get: (name: string) => env[name] } as unknown as ConfigService), sent };
}
const [registered, photo] = [Buffer.from('registered'), Buffer.from('photo')];

describe('Amazon and the face check', () => {
  it('a session has the movement only, keeps nothing, and gives the phone keys for this one step', async () => {
    const { faces, sent } = gateway(({ name }) => (name === 'AssumeRoleCommand' ? { Credentials: KEYS } : { SessionId: 's1' }));
    expect(await faces.start()).toEqual({ sessionId: 's1', region: 'ap-south-1', credentials: { accessKeyId: 'a', secretAccessKey: 'b', sessionToken: 'c', expiresAt: '2026-12-24T03:43:00.000Z' } });
    expect(sent.map(({ name }) => name)).toEqual(['AssumeRoleCommand', 'CreateFaceLivenessSessionCommand']);
    expect(sent[0].input).toMatchObject({ RoleArn: ROLE, DurationSeconds: 900 });
    expect(JSON.parse(sent[0].input.Policy as string).Statement).toEqual([{ Effect: 'Allow', Action: 'rekognition:StartFaceLivenessSession', Resource: '*' }]);
    expect(sent[1].input.Settings).toEqual({ AuditImagesLimit: 0, ChallengePreferences: [{ Type: 'FaceMovementChallenge' }] });
  });

  it('without the role for the phone the service is away, and nothing is asked', async () => {
    const { faces, sent } = gateway(() => ({}), {});
    await expect(faces.start()).rejects.toBeInstanceOf(FaceServiceAway);
    expect(sent).toEqual([]);
  });

  it.each([
    [{ Status: 'SUCCEEDED', Confidence: 80, ReferenceImage: { Bytes: registered } }, 'LIVE'],
    [{ Status: 'SUCCEEDED', Confidence: 79.9, ReferenceImage: { Bytes: registered } }, 'NOT_LIVE'],
    [{ Status: 'SUCCEEDED', Confidence: 99 }, 'NOT_LIVE'],
    [{ Status: 'FAILED' }, 'NOT_LIVE'],
    [{ Status: 'CREATED' }, 'NOT_FINISHED'], [{ Status: 'IN_PROGRESS' }, 'NOT_FINISHED'], [{ Status: 'EXPIRED' }, 'NOT_FINISHED'],
    [named('SessionNotFoundException'), 'NOT_FINISHED'],
  ])('the result %#', async (answer, state) => {
    expect((await gateway(() => answer).faces.result('s1')).state).toBe(state);
  });

  it.each([
    ['the only face', { FaceMatches: [{ Face: box(0.4) }], UnmatchedFaces: [] }, 'SAME'],
    ['the largest face, with somebody behind', { FaceMatches: [{ Face: box(0.4) }], UnmatchedFaces: [box(0.1)] }, 'SAME'],
    ['a small face beside a larger one', { FaceMatches: [{ Face: box(0.1) }], UnmatchedFaces: [box(0.4)] }, 'DIFFERENT'],
    ['somebody else', { FaceMatches: [], UnmatchedFaces: [box(0.4)] }, 'DIFFERENT'],
    ['nobody', {}, 'NO_FACE'],
    ['nobody, as Amazon also says it', named('InvalidParameterException'), 'NO_FACE'],
  ])('compares the photo of %s', async (_, answer, result) => {
    const { faces, sent } = gateway(() => answer);
    expect(await faces.compare(registered, photo)).toBe(result);
    expect(sent[0].input).toEqual({ SourceImage: { Bytes: registered }, TargetImage: { Bytes: photo }, SimilarityThreshold: 90 });
  });

  it.each(['InvalidImageFormatException', 'ImageTooLargeException'])('%s is about the picture, not about the service', async (name) => {
    await expect(gateway(() => named(name)).faces.compare(registered, photo)).rejects.toBeInstanceOf(PictureNotReadable);
  });

  it('a question that hangs ends as "away" after 15 seconds', async () => {
    jest.useFakeTimers();
    try {
      const { faces } = gateway(() => new Promise(() => undefined));
      const ends = Promise.all([faces.start(), faces.result('s1'), faces.compare(registered, photo)].map((work) => work.catch((error: unknown) => error)));
      await jest.advanceTimersByTimeAsync(15_000);
      for (const error of await ends) expect(error).toBeInstanceOf(FaceServiceAway);
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it('the clients give up by themselves, with an error', async () => {
    const real = new AwsFaceGateway({ get: () => undefined } as unknown as ConfigService) as unknown as Record<'rekognition' | 'sts', () => { config: { requestHandler: { configProvider: Promise<object> }; region: () => Promise<string> } }>;
    for (const client of ['rekognition', 'sts'] as const) {
      const { config } = real[client]();
      expect(await config.region()).toBe('ap-south-1');
      expect(await config.requestHandler.configProvider).toMatchObject({ connectionTimeout: 2_000, requestTimeout: 6_000, socketTimeout: 6_000, throwOnRequestTimeout: true });
    }
  });

  it('every other error means that the service is away, without its details', async () => {
    const { faces } = gateway(() => named('ThrottlingException'));
    for (const work of [faces.start(), faces.result('s1'), faces.compare(registered, photo)]) {
      const error = await work.catch((one: unknown) => one);
      expect(error).toBeInstanceOf(FaceServiceAway);
      expect(String(error)).not.toContain('secret');
    }
  });
});
