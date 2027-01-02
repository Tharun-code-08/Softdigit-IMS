import { Logger } from '@nestjs/common';
import { MOBILE_APP_CLIENT } from '@/common/auth/app-session';
import { RequestContextStore } from '@/common/context/request-context';
import type { RequestUser } from '@/common/types/request-user';
import { VoiceQuestionService, type SpokenQuestion } from './voice-question.service';
import { wavFile } from './wav.testing';

const user = { id: 'u1', companyId: 'c1', permissions: [] } as unknown as RequestUser & { companyId: string };
const KEY = '7a0f6a52-3d4e-4b7a-9c05-1e2d7f8a6b90';
const RESETS = '2027-01-31T18:30:00.000Z';
const three = wavFile({ seconds: 3 });
const PHONE = { 'x-app-version': '1.2.0' };

type Options = { settings?: Record<string, string>; available?: boolean; gate?: unknown; room?: boolean; switches?: Record<string, { below: string | null }>; text?: string; redis?: 'down' };

function harness(options: Options = {}) {
  const steps: string[] = [];
  const store = new Map<string, string>();
  const reach = () => {
    if (options.redis === 'down') throw new Error('out of reach');
  };
  const redis = {
    get: jest.fn(async (key: string) => (reach(), store.get(key) ?? null)),
    set: jest.fn(async (key: string, value: string, _ex: 'EX', _seconds: number, only?: 'NX') => {
      reach();
      if (only && store.has(key)) return null;
      store.set(key, value);
      return 'OK' as const;
    }),
    del: jest.fn(async (key: string) => (reach(), Number(store.delete(key)))),
  };
  const speech = {
    available: () => options.available ?? true,
    model: () => 'amazon-transcribe',
    providerName: () => 'amazon-transcribe',
    costMicros: () => 2_500,
    transcribeWav: jest.fn(async (..._args: unknown[]) => (steps.push('hear'), options.text ?? ' how much\nsugar  is left ')),
  };
  const usage = { record: jest.fn(async (_row: Record<string, unknown>) => (steps.push('charge'), 'row')) };
  const allowance = {
    hasRoom: jest.fn(async () => (steps.push('allowance'), options.room ?? true)),
    view: jest.fn(async () => ({ percentUsed: 12, state: 'ok', resetsAt: RESETS })),
  };
  const guardrails = { gate: jest.fn(async () => (steps.push('gate'), options.gate ?? { allowed: true })) };
  const releases = { phoneRules: jest.fn(async () => ({ switches: options.switches ?? {} })) };
  const settings: Record<string, string> = { SPEECH_APP_ENABLED: 'true', ...options.settings };
  const service = new VoiceQuestionService(speech as never, usage as never, allowance as never, guardrails as never, releases as never, { get: (key: string) => settings[key] } as never, redis as never);
  const hear = (question: SpokenQuestion = {}, headers = PHONE) =>
    RequestContextStore.run({ requestId: 'r1', client: MOBILE_APP_CLIENT }, () => service.hear(user, { audio: three, clientKey: KEY, ...question }, headers));
  return { service, hear, steps, store, redis, speech, usage, allowance, guardrails, releases };
}
const refusalOf = (work: Promise<unknown>) => work.then(() => null, (err: { getStatus: () => number; getResponse: () => Record<string, unknown> }) => ({ status: err.getStatus(), ...err.getResponse() }));

describe('a spoken question', () => {
  let logged: jest.SpyInstance[];
  beforeEach(() => {
    logged = (['log', 'warn', 'error'] as const).map((level) => jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined));
  });
  afterEach(() => jest.restoreAllMocks());

  it('is asked for only after everything that may stop it, and then paid for once', async () => {
    const h = harness();
    await expect(h.hear({ language: 'ta-IN' })).resolves.toEqual({ text: 'how much sugar is left', seconds: 3, usage: { percentUsed: 12, state: 'ok', resetsAt: RESETS } });
    expect(h.steps).toEqual(['gate', 'allowance', 'hear', 'charge']);
    expect(h.speech.transcribeWav).toHaveBeenCalledWith(three, expect.objectContaining({ sampleRate: 16_000, seconds: 3 }), expect.any(AbortSignal), 'ta-IN');
    expect(h.usage.record).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'c1', userId: 'u1', purpose: 'ASSISTANT', round: 1, costMicros: 2_500, durationMs: 3_000 }));
  });

  it('gives the same words for the same recording, and hears another one under the same key', async () => {
    const h = harness();
    const first = await h.hear();
    await expect(h.hear()).resolves.toEqual(first);
    expect(h.speech.transcribeWav).toHaveBeenCalledTimes(1);
    expect(h.usage.record).toHaveBeenCalledTimes(1);
    await h.hear({ audio: wavFile({ seconds: 2 }) });
    expect(h.speech.transcribeWav).toHaveBeenCalledTimes(2);
  });

  it('gives back what was paid for although the allowance is used up since', async () => {
    const h = harness();
    const first = await h.hear();
    h.allowance.hasRoom.mockResolvedValue(false);
    await expect(h.hear()).resolves.toEqual(first);
  });

  it('is heard by one at a time', async () => {
    const h = harness();
    let done!: (text: string) => void;
    h.speech.transcribeWav.mockReturnValueOnce(new Promise<string>((resolve) => (done = resolve)));
    const first = h.hear();
    while (!h.speech.transcribeWav.mock.calls.length) await new Promise((resolve) => setImmediate(resolve));
    expect(await refusalOf(h.hear())).toMatchObject({ status: 409, code: 'VOICE_IN_PROGRESS' });
    done('sugar');
    await expect(first).resolves.toMatchObject({ text: 'sugar' });
    expect(h.usage.record).toHaveBeenCalledTimes(1);
  });

  it('can be sent again at once when the service failed, which costs nothing', async () => {
    const h = harness();
    h.speech.transcribeWav.mockRejectedValueOnce(new Error('down'));
    expect(await refusalOf(h.hear())).toMatchObject({ status: 503, code: 'VOICE_NOT_HEARD' });
    expect(h.usage.record).not.toHaveBeenCalled();
    await expect(h.hear()).resolves.toMatchObject({ text: 'how much sugar is left' });
  });

  it('without a word in it is an answer, and was heard', async () => {
    const h = harness({ text: '  ' });
    await expect(h.hear()).resolves.toMatchObject({ text: '', seconds: 3 });
    expect(h.usage.record).toHaveBeenCalledTimes(1);
  });

  it('is heard again when Redis is out of reach', async () => {
    const h = harness({ redis: 'down' });
    await h.hear();
    await expect(h.hear()).resolves.toMatchObject({ text: 'how much sugar is left' });
    expect(h.speech.transcribeWav).toHaveBeenCalledTimes(2);
  });

  it('leaves its words in no log', async () => {
    const h = harness();
    await h.hear();
    const lines = logged.flatMap((spy) => spy.mock.calls.map(([line]) => String(line)));
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join('\n')).not.toContain('sugar');
  });

  it.each<[string, Options, SpokenQuestion, Record<string, unknown>]>([
    ['the setting is not there', { settings: { SPEECH_APP_ENABLED: '' } }, {}, { status: 503, code: 'VOICE_UNAVAILABLE' }],
    ['no service is set up', { available: false }, {}, { status: 503, code: 'VOICE_UNAVAILABLE' }],
    ['the office switched it off', { switches: { 'assistant-voice': { below: null } } }, {}, { status: 503, code: 'VOICE_UNAVAILABLE' }],
    ['the office switched Ask AI off', { switches: { assistant: { below: null } } }, {}, { status: 503, code: 'VOICE_UNAVAILABLE' }],
    ['it is off for this build', { switches: { 'assistant-voice': { below: '1.3.0' } } }, {}, { status: 503, code: 'VOICE_UNAVAILABLE' }],
    ['AI is off for the workspace', { gate: { allowed: false, reason: 'tenant_paused' } }, {}, { status: 403, code: 'AI_OFF', message: expect.stringContaining('turned off for your workspace') }],
    ['AI is stopped everywhere', { gate: { allowed: false, reason: 'stopped' } }, {}, { status: 403, code: 'AI_OFF', message: expect.stringContaining('paused') }],
    ['the allowance is used up', { room: false }, {}, { status: 403, code: 'AI_ALLOWANCE_USED', message: "You have used this month's AI allowance. It starts again on 1 February.", details: { resetsAt: RESETS } }],
    ['it has no key', {}, { clientKey: undefined }, { status: 400, code: 'CLIENT_KEY_REQUIRED' }],
    ['there is no sound', {}, { audio: undefined }, { status: 400, code: 'AUDIO_REQUIRED' }],
    ['it is no recording', {}, { audio: Buffer.from('ID3 an mp3 file') }, { status: 400, code: 'AUDIO_NOT_READABLE' }],
    ['it is too long', {}, { audio: wavFile({ seconds: 32, sampleRate: 8_000 }) }, { status: 400, code: 'AUDIO_TOO_LONG', message: 'Keep it under 30 seconds.' }],
    ['it is longer than the setting', { settings: { SPEECH_APP_MAX_SECONDS: '5' } }, { audio: wavFile({ seconds: 7 }) }, { status: 400, code: 'AUDIO_TOO_LONG', message: 'Keep it under 5 seconds.' }],
  ])('is not heard when %s', async (_why, options, question, refusal) => {
    const h = harness(options);
    expect(await refusalOf(h.hear(question))).toMatchObject(refusal);
    expect(h.speech.transcribeWav).not.toHaveBeenCalled();
    expect(h.usage.record).not.toHaveBeenCalled();
  });

  it('may run on for a moment, as a recorder does that is told to end at the limit', async () => {
    await expect(harness().hear({ audio: wavFile({ seconds: 30.5, sampleRate: 8_000 }) })).resolves.toMatchObject({ seconds: 30.5 });
  });

  it('is open for a newer build than the one it is off for', async () => {
    await expect(harness({ switches: { 'assistant-voice': { below: '1.2.0' } } }).hear()).resolves.toMatchObject({ seconds: 3 });
  });
});
