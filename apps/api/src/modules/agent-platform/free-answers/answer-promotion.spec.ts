import { findPromotions, type Learnt } from './answer-promotion';
import { parseFreeAnswerControls } from './free-answer-controls.service';

const QUESTION = 'how do i change the invoice format';
const ANSWER = 'Open Settings and choose Document templates.';

const entry = (companyId: string, over: Partial<Learnt> = {}): Learnt => ({
  id: `${companyId}-${over.question ?? QUESTION}`,
  companyId,
  question: QUESTION,
  questionHash: over.question ?? QUESTION,
  language: 'en',
  embedding: null,
  answer: ANSWER,
  answerEmbedding: null,
  ...over,
});

const names = () => ['ravi stores'];
const run = (entries: Learnt[], shared: Learnt[] = []) => findPromotions(entries, shared, 0.92, names);

describe('sharing an answer with every workspace', () => {
  it('needs three workspaces that were given the same answer', () => {
    expect(run([entry('a'), entry('b')])).toHaveLength(0);
    const [promotion] = run([entry('a'), entry('b'), entry('c')]);
    expect(promotion!.entry.answer).toBe(ANSWER);
    expect(promotion!.sources).toHaveLength(3);
  });

  it('counts workspaces, not entries', () => {
    expect(run([entry('a'), entry('a', { id: 'a2' }), entry('b')])).toHaveLength(0);
  });

  it('does not share answers that disagree', () => {
    expect(run([entry('a'), entry('b', { answer: 'Open Products.' }), entry('c', { answer: 'Open Reports.' })])).toHaveLength(0);
  });

  it('never shares a question carrying a word that is not the app’s', () => {
    const q = { question: 'how do i add zubeida as a customer' };
    expect(run([entry('a', q), entry('b', q), entry('c', q)])).toHaveLength(0);
  });

  it('never picks an answer with a word only one workspace was given, or a company name', () => {
    const only = `${ANSWER} Ask Zubeida.`;
    const picked = run([entry('a', { answer: only, answerEmbedding: null }), entry('b'), entry('c'), entry('d')]);
    expect(picked[0]!.entry.answer).toBe(ANSWER);
    const named = `${ANSWER} Ravi Stores uses the second one.`;
    expect(run(['a', 'b', 'c'].map((c) => entry(c, { answer: named })))).toHaveLength(0);
  });

  it('leaves alone what is already shared, or was retired', () => {
    expect(run([entry('a'), entry('b'), entry('c')], [entry('x', { companyId: null })])).toHaveLength(0);
  });
});

describe('free answer controls', () => {
  it('defaults to on, sharing, and the environment’s cache mode', () => {
    expect(parseFreeAnswerControls(undefined)).toEqual({ enabled: true, learned: null, sharing: true });
    expect(parseFreeAnswerControls({ enabled: false, learned: 'enforce', sharing: false })).toEqual({ enabled: false, learned: 'enforce', sharing: false });
    expect(parseFreeAnswerControls({ learned: 'always' }).learned).toBeNull();
  });
});
