import { carriedKeyAnswer, newKeyAnswer, questionIn } from './restore-answer';
import { MadeUpRestoreKey } from './testing/made-up-restore-key.testing';

const key = new MadeUpRestoreKey();
const made = key.make({ challenge: 'first', rp: { id: 'example.com' }, user: { id: 'dTE' } });
const used = key.use({ challenge: 'second' });

describe('what Android hands over for a restore key', () => {
  it('is read by the fields that count, whatever else comes along', () => {
    const { clientDataJSON, attestationObject } = made.response;
    expect(newKeyAnswer({ ...made, later: { anything: true } })).toEqual({
      id: key.id, rawId: key.id, type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON, attestationObject },
    });
    expect(carriedKeyAnswer({ ...used, later: 1 })).toEqual({ id: key.id, rawId: key.id, type: 'public-key', clientExtensionResults: {}, response: used.response });
  });

  it('names the question that was signed', () => {
    expect(questionIn(made)).toBe('first');
    expect(questionIn(used)).toBe('second');
    for (const data of ['no json', '[]', 'null', '{}', '{"challenge":5}']) {
      expect(questionIn({ response: { clientDataJSON: Buffer.from(data).toString('base64url') } })).toBe('');
    }
  });

  it('is none without one of these fields, or when one is no base64url', () => {
    for (const nothing of [null, undefined, 'text', 5, [], {}]) {
      expect(newKeyAnswer(nothing)).toBeNull();
      expect(carriedKeyAnswer(nothing)).toBeNull();
    }
    expect(newKeyAnswer(used)).toBeNull();
    expect(carriedKeyAnswer(made)).toBeNull();
    for (const field of ['clientDataJSON', 'authenticatorData', 'signature', 'userHandle']) {
      for (const wrong of [undefined, '', 5, 'a b', { length: 3 }]) expect(carriedKeyAnswer({ ...used, response: { ...used.response, [field]: wrong } })).toBeNull();
    }
    for (const wrong of [{ id: undefined }, { rawId: 'another' }, { type: 'password' }, { id: 'A'.repeat(1365), rawId: 'A'.repeat(1365) }]) expect(carriedKeyAnswer({ ...used, ...wrong })).toBeNull();
  });
});
