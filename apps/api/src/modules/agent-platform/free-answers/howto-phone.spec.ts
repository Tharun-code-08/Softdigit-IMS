import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { inAppPrompt } from '../ai/ai-orchestrator.service';
import { PHONE_JOBS, PHONE_LISTS, PHONE_WORDING } from '../assistant/phone-wording';
import { HOW_TOS, matchHowTo } from './howto';

const PHONE = join(__dirname, '../../../../../mobile/src/lib');
/** Where the phone app lists the jobs of its Homes, by the newer name first. */
const JOB_FILES = ['apps/jobs.ts', 'home-jobs.ts'];

/** What the phone app calls its pages, buttons and apps, read from the source: it cannot be loaded here. */
const namesIn = (file: string): string[] => [...readFileSync(join(PHONE, file), 'utf8').matchAll(/\b(?:label|title):\s*(['"])(.+?)\1/g)].map((found) => found[2]!);

const jobFile = JOB_FILES.find((file) => existsSync(join(PHONE, file)));
const pages = namesIn('apps/manifest.ts');
// A job may take its name from the page list.
const jobs = jobFile ? [...namesIn(jobFile), ...pages] : [];

type App = keyof typeof PHONE_JOBS;
const inApp = (names: Record<App, readonly string[]>, app: string): readonly string[] => names[app.toLowerCase() as App] ?? [];
const boldIn = (text: string): string[] => [...text.matchAll(/\*\*(.+?)\*\*/g)].map((found) => found[1]!);
const onPhone = HOW_TOS.filter(({ phone }) => !phone.onWebsite);

describe('the names the assistant gives on the phone', () => {
  it('finds the lists of the phone app', () => {
    // Neither file is there: the jobs of Home have moved. Name their new file in JOB_FILES.
    expect(jobFile).toBeDefined();
    expect(pages.length).toBeGreaterThan(20);
  });

  it.each([...PHONE_JOBS.inventory, ...PHONE_JOBS.accounting])('there is a job “%s” on a Home', (name) => expect(jobs).toContain(name));

  it.each([...PHONE_LISTS.inventory, ...PHONE_LISTS.accounting])('there is a list “%s”', (name) => expect(pages).toContain(name));

  it('there is a page where the rest of a short list is', () => {
    const named = (words: string) => words.replace(/^under /, '');
    expect(pages.some((name) => name.startsWith(named(PHONE_WORDING.moreLowStock)))).toBe(true);
    expect(pages).toContain(named(PHONE_WORDING.moreDues));
  });
});

describe('a how-to question on the phone', () => {
  it.each(onPhone.map(({ id, phone }) => [id, phone.en, phone.hi]))('%s names only what the app has', (_id, en, hi) => {
    const known = ['Home', 'Inventory', 'Accounting', ...Object.values(PHONE_JOBS).flat(), ...Object.values(PHONE_LISTS).flat()];
    expect(boldIn(en).filter((name) => !known.includes(name))).toEqual([]);
    expect(boldIn(en).length).toBeGreaterThan(1);
    // In the app that has it.
    for (const [, app, name] of en.matchAll(/In \*\*(.+?)\*\*, tap \*\*(.+?)\*\* on \*\*Home\*\*/g)) expect([app, inApp(PHONE_JOBS, app!)]).toEqual([app, expect.arrayContaining([name])]);
    for (const [, app, name] of en.matchAll(/[Ii]n \*\*(.+?)\*\*, open \*\*(.+?)\*\*/g)) expect([app, inApp(PHONE_LISTS, app!)]).toEqual([app, expect.arrayContaining([name])]);
    // Both languages send to the same places.
    expect([...new Set(boldIn(hi))].sort()).toEqual([...new Set(boldIn(en))].sort());
  });

  it.each(HOW_TOS.filter(({ phone }) => phone.onWebsite).map(({ id, phone }) => [id, phone.en, phone.hi]))('%s says that it is done on the website', (_id, en, hi) => {
    expect(en).toMatch(/^That is done on the website: /);
    expect(hi).toMatch(/^Ye website par hota hai: /);
  });

  it('never speaks of the website’s sidebar or keys, nor of a tab that other versions of the app call something else', () => {
    const prompt = [true, false].map((drafting) => inAppPrompt({ drafting, phone: true }));
    const answers = HOW_TOS.flatMap(({ phone }) => [phone.en, phone.hi]);
    for (const text of [...answers, ...Object.values(PHONE_WORDING)]) expect(text).not.toMatch(/ctrl|paperclip|\bTransactions\b|\bDocuments\b/i);
    for (const text of prompt) expect(text).not.toMatch(/ctrl\+|paperclip|The sidebar has|Stock overview/i);
    for (const text of onPhone.flatMap(({ phone }) => [phone.en, phone.hi])) expect(text).not.toMatch(/sidebar|excel|csv|spreadsheet|→/i);
  });

  it('is answered in the words of the app only there, in the language of the question', () => {
    const may = ['purchase_order:read'];
    expect(matchHowTo('How do I receive stock from a supplier?', may, true)?.body).toContain('tap **Receive goods** on **Home**');
    expect(matchHowTo('receive goods kaise kare', may, true)?.body).toContain('dabayein');
    expect(matchHowTo('How do I receive stock from a supplier?', may)?.body).toContain('**Buying → Goods Receipt**');
  });
});

describe('the prompt of the app', () => {
  it('has the words of the website or of the phone, and the same rules', () => {
    for (const drafting of [true, false]) {
      const [website, phone] = [false, true].map((isPhone) => inAppPrompt({ drafting, phone: isPhone }));
      expect(website).toContain('Ctrl+K searches and opens any page.');
      expect(phone).toContain(PHONE_WORDING.howTo);
      for (const prompt of [website!, phone!]) expect(prompt).toContain('*Language*: Answer in the language and script the person wrote in');
      expect(phone!.includes(PHONE_WORDING.manyAtOnce)).toBe(drafting);
    }
  });
});
