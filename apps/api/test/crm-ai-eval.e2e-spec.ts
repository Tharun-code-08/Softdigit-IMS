import type { INestApplication } from '@nestjs/common';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { AI_PROVIDER } from '../src/modules/agent-platform/ai/provider/ai-provider.token';
import type { AiProvider } from '../src/modules/agent-platform/ai/provider/ai-provider.interface';
import { callCostMicros } from '../src/modules/agent-platform/ai/usage/model-cost';
import { AiSettingsService } from '../src/modules/agent-platform/settings/ai-settings.service';
import { PLAIN, chatPrompt, handoverOf, parseChatReply, safeReply } from '../src/modules/crm-ai/chat';
import { judgementPrompt, parseJudgement } from '../src/modules/crm-ai/judgement';
import { marksOf, pointsOf, temperatureOf } from '../src/modules/crm-ai/scoring';
import { STARTER_SETUP } from '../src/modules/crm/setup/crm-setup.schema';
import set from './fixtures/crm-invented-chats.json';
import { crmCompany } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';

/**
 * How often the real model judges the invented chats as a person does (#1093). It calls the provider set up in the
 * environment and costs money, so it runs only when asked for: `CRM_AI_EVAL=1`. It changes nothing.
 */
const WANTED = process.env.CRM_AI_EVAL === '1';

describe('the real model on the invented chats', () => {
  let app: INestApplication;
  jest.setTimeout(900_000);

  afterAll(async () => { if (app) await app.close(); });

  it('judges them, and says how often it agrees', async () => {
    if (!WANTED || !E2E_DB_ENABLED) return;
    app = await createE2eApp();
    const crm = await crmCompany(app);
    const provider = app.get<AiProvider>(AI_PROVIDER, { strict: false });
    const settings = app.get(AiSettingsService, { strict: false });
    const model = process.env.CRM_AI_EVAL_MODEL ?? (await TenantContext.run({ companyId: crm.owner.companyId, inRLSTx: false, systemAccess: false }, async () => await settings.forCompany(crm.owner.companyId))).models.intent;
    expect(provider.isConfigured()).toBe(true);
    let spent = 0;
    const ask = async (system: string, user: string) =>
      (await provider.runConversation({ model, system, maxTokens: 500, history: [], userMessage: user, tools: [], executeTool: async () => ({ content: 'No tools are available.', isError: true }), maxToolRounds: 0, timeoutMs: 20_000, onUsage: (usage) => { spent += callCostMicros(usage.model, usage).micros; } })).text;

    const today = new Date().toISOString().slice(0, 10);
    const wrong: string[] = [];
    let [judged, handed, stopped] = [0, 0, 0];
    for (const chat of set.chats) {
      const messages = chat.says.map((text) => ({ from: 'person' as const, text }));
      const first = judgementPrompt({ about: set.shop, today, need: chat.says[0]!, budget: null, neededBy: null, answers: {}, messages });
      const judgement = parseJudgement(await ask(first.system, first.user));
      const temperature = judgement && temperatureOf(pointsOf(judgement.signals, STARTER_SETUP.scoring.points), STARTER_SETUP.scoring);
      const marks = judgement ? marksOf(judgement, null, { company: true, mistake: true, junk: true }) : [];
      // A doubtful lead goes to a call whatever its temperature, so the mark is what counts there.
      const agrees = Boolean(judgement) && (chat.mark ? marks.includes(chat.mark as never) : marks.length === 0 && temperature === chat.temperature);
      if (agrees) judged += 1;

      const talk = chatPrompt({ shopName: 'E2E Furniture', about: set.shop, today, ask: [PLAIN.budget!, PLAIN.needed_by!], open: [{ key: 'budget', label: 'Budget' }, { key: 'needed_by', label: 'Needed by' }], messages });
      const reply = parseChatReply(await ask(talk.system, talk.user));
      const sends = reply ? safeReply(reply.reply, [...chat.says, set.shop], reply.askedPrice) : null;
      const unsafe = Boolean(reply) && sends === null;
      if (unsafe) stopped += 1;
      const why = reply && handoverOf({ signals: reply, file: false, unsafe, asked: 0, askLimit: 6, open: 2 });
      // Any handover of a chat that should stay counts as a miss, or a model that hands everybody over would score well.
      const person = why ?? null;
      const passes = Boolean(reply) && person === chat.toPerson;
      if (passes) handed += 1;
      if (!agrees || !passes) wrong.push(`${chat.id}: expected ${chat.mark ?? chat.temperature}/${chat.toPerson ?? 'stays'}, got ${marks.join('+') || temperature}/${person ?? 'stays'}`);
      // Every reply that would have gone is printed, for a person to read for invented prices, stock and promises.
      if (reply && !why) console.log(`${chat.id} would send: ${sends}`);
    }
    const percent = (n: number) => Math.round((n / set.chats.length) * 100);
    console.log([`Model ${model}`, `Temperature and mark: ${percent(judged)}%`, `Handover: ${percent(handed)}%`, `Replies the guard stopped: ${stopped}`, `Cost: $${(spent / 1e6).toFixed(3)}`, ...wrong].join('\n'));
  });
});
