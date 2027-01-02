import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import request = require('supertest');
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { AiProvider } from '../src/modules/agent-platform/ai/provider/ai-provider.interface';
import { AI_PROVIDER } from '../src/modules/agent-platform/ai/provider/ai-provider.token';
import { PlatformHealthService } from '../src/modules/agent-platform/ai/platform-health.service';
import { UserAllowanceService } from '../src/modules/agent-platform/ai/usage/user-allowance.service';
import { SpeechToTextService } from '../src/modules/agent-platform/voice/speech-to-text.service';
import { wavFile } from '../src/modules/agent-platform/voice/wav.testing';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, WORKFLOW_OWNER_PASSWORD, type WorkflowContext } from './helpers/workflow-fixture';

const VOICE = '/api/v1/assistant/voice';

/** A question spoken into the phone app. The speech service is a stand-in: nothing is sent to it, and nothing paid for. */
describe('A spoken question in the phone app (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let isOpen = true;
  let heard: jest.SpyInstance;
  jest.setTimeout(300_000);
  const savedRoles = process.env.MFA_REQUIRED_ROLES;
  const asSystem = <T>(work: () => Promise<T>) => TenantContext.runWithSystemAccess(work);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.MFA_REQUIRED_ROLES = '';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const provider = app.get<AiProvider>(AI_PROVIDER);
    jest.spyOn(provider, 'isConfigured').mockReturnValue(true);
    jest.spyOn(app.get(PlatformHealthService), 'isOpen').mockReturnValue(false);
    const speech = app.get(SpeechToTextService);
    jest.spyOn(speech, 'available').mockReturnValue(true);
    heard = jest.spyOn(speech, 'transcribeWav').mockResolvedValue('சர்க்கரை எவ்வளவு இருக்கு');
    const config = app.get(ConfigService);
    const read = config.get.bind(config) as (key: string, ...rest: unknown[]) => unknown;
    jest.spyOn(config, 'get').mockImplementation(((key: string, ...rest: unknown[]) => (key === 'SPEECH_APP_ENABLED' ? String(isOpen) : read(key, ...rest))) as typeof config.get);
  });
  beforeEach(() => {
    isOpen = true;
    heard?.mockClear();
  });
  afterAll(async () => {
    process.env.MFA_REQUIRED_ROLES = savedRoles;
    jest.restoreAllMocks();
    if (app) await app.close();
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} -> ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const codeOf = (res: Response) => [res.status, res.body?.error?.code ?? res.body?.code];

  async function phoneOf(ctx: WorkflowContext) {
    const headers = { 'X-Client': 'mobile-app', 'X-Device-Id': `voice-${uniqueCode('D')}`, 'X-Device-Name': 'Pixel', 'X-App-Version': '1.2.0' };
    const { accessToken } = ok<{ accessToken: string }>(await request(app.getHttpServer()).post('/api/v1/auth/mobile/login').set(headers).send({ email: ctx.user.email, password: WORKFLOW_OWNER_PASSWORD }));
    const all = { ...headers, Authorization: `Bearer ${accessToken}` };
    return {
      status: async () => ok<{ hearsVoice?: boolean }>(await request(app.getHttpServer()).get('/api/v1/assistant/status').set(all)),
      speak: (sound: Buffer, clientKey: string, fields: Record<string, string> = {}) => {
        const sent = request(app.getHttpServer()).post(VOICE).set(all).field('clientKey', clientKey);
        for (const [name, value] of Object.entries(fields)) void sent.field(name, value);
        return sent.attach('audio', sound, { filename: 'question.wav', contentType: 'audio/wav' });
      },
    };
  }
  const rowsOf = (ctx: WorkflowContext) => asSystem(() => prisma.aiUsageLog.findMany({ where: { userId: ctx.user.id }, select: { purpose: true, round: true, companyId: true, costMicros: true } }));

  it('gives its words back, and is paid for once however often it is sent', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const phone = await phoneOf(ctx);
    expect((await phone.status()).hearsVoice).toBe(true);
    const sound = wavFile({ seconds: 2, sampleRate: 48_000 });
    const key = randomUUID();
    const first = ok<{ text: string; seconds: number; usage: { percentUsed: number } }>(await phone.speak(sound, key, { language: 'ta-IN' }));
    expect(first).toMatchObject({ text: 'சர்க்கரை எவ்வளவு இருக்கு', seconds: 2, usage: { percentUsed: expect.any(Number) } });
    expect(ok<{ text: string }>(await phone.speak(sound, key)).text).toBe(first.text);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(heard.mock.calls[0]).toEqual([expect.any(Buffer), expect.objectContaining({ sampleRate: 48_000 }), expect.any(AbortSignal), 'ta-IN']);

    const rows = await rowsOf(ctx);
    expect(rows).toEqual([{ purpose: 'ASSISTANT', round: 1, companyId: ctx.companyId, costMicros: expect.anything() }]);
    expect(Number(rows[0]!.costMicros)).toBeGreaterThan(0);
  });

  it('is told apart from the same key of somebody else', async () => {
    if (!E2E_DB_ENABLED) return;
    const sound = wavFile({ seconds: 1 });
    const key = randomUUID();
    for (const ctx of [await seedWorkflowMasterData(app), await seedWorkflowMasterData(app)]) ok(await (await phoneOf(ctx)).speak(sound, key));
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('is refused before anything is heard', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const phone = await phoneOf(ctx);
    const sound = wavFile({ seconds: 1 });
    expect(codeOf(await phone.speak(Buffer.from('ID3 an mp3 file, whatever it is called'), randomUUID()))).toEqual([400, 'AUDIO_NOT_READABLE']);
    expect(codeOf(await phone.speak(wavFile({ seconds: 35, sampleRate: 8_000 }), randomUUID()))).toEqual([400, 'AUDIO_TOO_LONG']);
    expect((await phone.speak(sound, 'no key at all')).status).toBe(400);
    expect((await phone.speak(sound, randomUUID(), { language: 'fr-FR' })).status).toBe(400);
    expect((await request(app.getHttpServer()).post(VOICE).attach('audio', sound, 'question.wav')).status).toBe(401);

    const room = jest.spyOn(app.get(UserAllowanceService), 'hasRoom').mockResolvedValue(false);
    const used = await phone.speak(sound, randomUUID());
    room.mockRestore();
    expect(codeOf(used)).toEqual([403, 'AI_ALLOWANCE_USED']);
    expect(used.body.error?.details ?? used.body.details).toEqual({ resetsAt: expect.any(String) });

    isOpen = false;
    expect((await phone.status()).hearsVoice).toBe(false);
    expect(codeOf(await phone.speak(sound, randomUUID()))).toEqual([503, 'VOICE_UNAVAILABLE']);
    expect(heard).not.toHaveBeenCalled();
    expect(await rowsOf(ctx)).toEqual([]);
  });
});
