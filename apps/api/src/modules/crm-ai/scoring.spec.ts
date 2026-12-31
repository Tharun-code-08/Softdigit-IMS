import { STARTER_SETUP, storedSetup } from '../crm/setup/crm-setup.schema';
import { marksOf, pointsOf, temperatureOf } from './scoring';

const signals = { saidNeed: false, saidBudget: false, saidWhen: false, soon: false, business: false, askedPrice: false, onlyLooking: false };
const { scoring, ai } = STARTER_SETUP;

describe('scoring a lead', () => {
  it('adds the points of the signals that are there, never below zero', () => {
    expect(pointsOf({ ...signals, saidNeed: true, saidBudget: true }, scoring.points)).toBe(40);
    expect(pointsOf({ ...signals, onlyLooking: true }, scoring.points)).toBe(0);
  });

  it('calls it Hot, Warm or Cold by the shop\'s own lines', () => {
    expect([60, 59, 30, 29, 0].map((points) => temperatureOf(points, scoring))).toEqual(['HOT', 'WARM', 'WARM', 'COLD', 'COLD']);
  });

  it('follows the points a shop changed', () => {
    expect(pointsOf({ ...signals, business: true }, { ...scoring.points, business: 80 })).toBe(80);
  });

  const none = { mistake: false, junk: false, detailsDoNotFit: false };
  it('marks a company that looks wrong: a GSTIN that is not valid, or details that do not fit', () => {
    expect(marksOf(none, 'NOT-A-GSTIN', ai.marks)).toEqual(['COMPANY']);
    expect(marksOf(none, '27AAPFU0939F1ZV', ai.marks)).toEqual([]);
    expect(marksOf({ ...none, detailsDoNotFit: true }, null, ai.marks)).toEqual(['COMPANY']);
  });

  it('marks a mistaken tap and junk, and leaves out what is switched off', () => {
    expect(marksOf({ ...none, mistake: true, junk: true }, null, ai.marks)).toEqual(['MISTAKE', 'JUNK']);
    expect(marksOf({ ...none, mistake: true, junk: true, detailsDoNotFit: true }, 'bad', { company: false, mistake: false, junk: true })).toEqual(['JUNK']);
  });

  it('gives a setup stored before this step the same starting points, with scoring off', () => {
    const { scoring: _scoring, ai: _ai, ...old } = STARTER_SETUP;
    const { aiScore: _aiScore, ...features } = old.features;
    const read = storedSetup({ ...old, features });
    expect(read.scoring).toEqual(scoring);
    expect(read.ai).toEqual(ai);
    expect(read.features.aiScore).toBe(false);
  });
});
