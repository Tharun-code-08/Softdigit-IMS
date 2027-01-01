import { beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetTaggedSettings, readTagged, type TaggedAnswer } from './settings-tag';

type Settings = { version: number };
const whole = (version: number, tag: string | null = `"v${version}"`): TaggedAnswer<Settings> => ({ isSame: false, settings: { version }, tag });
const same: TaggedAnswer<Settings> = { isSame: true, settings: null, tag: null };
const empty: TaggedAnswer<Settings> = { isSame: false, settings: null, tag: null };

/** Answers one after another, and says which tags were sent. */
function server(...answers: Array<TaggedAnswer<Settings> | Error>) {
  const ask = vi.fn(async (_tag: string | null) => {
    const answer = answers.shift();
    if (!answer || answer instanceof Error) throw answer ?? new Error('Not expected');
    return answer;
  });
  return { ask, tags: () => ask.mock.calls.map(([tag]) => tag) };
}

beforeEach(forgetTaggedSettings);

describe('settings with their tag', () => {
  it('asks for all of them first, and then only whether they have changed', async () => {
    const { ask, tags } = server(whole(1), same, whole(2), same);
    const first = await readTagged('A:u1:main', ask);
    expect(await readTagged('A:u1:main', ask)).toBe(first);
    expect(await readTagged('A:u1:main', ask)).toEqual({ version: 2 });
    expect(await readTagged('A:u1:main', ask)).toEqual({ version: 2 });
    expect(tags()).toEqual([null, '"v1"', '"v1"', '"v2"']);
  });

  it('keeps one for each person, company and shop', async () => {
    const { ask, tags } = server(whole(1), whole(2), whole(3), whole(4), same);
    for (const whose of ['A:u1:main', 'A:u1:town', 'B:u1:main', 'A:u2:main']) await readTagged(whose, ask);
    expect(await readTagged('A:u1:town', ask)).toEqual({ version: 2 });
    expect(tags()).toEqual([null, null, null, null, '"v2"']);
  });

  it('asks for all of them again once they were forgotten', async () => {
    const { ask, tags } = server(whole(1), whole(1));
    await readTagged('A:u1:main', ask);
    forgetTaggedSettings();
    await readTagged('A:u1:main', ask);
    expect(tags()).toEqual([null, null]);
  });

  it('asks without the tag when something on the way has emptied the answer', async () => {
    const { ask, tags } = server(whole(1), empty, whole(1));
    await readTagged('A:u1:main', ask);
    expect(await readTagged('A:u1:main', ask)).toEqual({ version: 1 });
    expect(tags()).toEqual([null, '"v1"', null]);
  });

  it('works with a server that gives no tag', async () => {
    const { ask, tags } = server(whole(1, null), whole(2, null));
    await readTagged('A:u1:main', ask);
    expect(await readTagged('A:u1:main', ask)).toEqual({ version: 2 });
    expect(tags()).toEqual([null, null]);
  });

  it('fails when there is no answer or no settings in it, and asks with the tag again later', async () => {
    const { ask, tags } = server(whole(1), new Error('Network Error'), same);
    await readTagged('A:u1:main', ask);
    await expect(readTagged('A:u1:main', ask)).rejects.toThrow('Network Error');
    expect(await readTagged('A:u1:main', ask)).toEqual({ version: 1 });
    expect(tags()).toEqual([null, '"v1"', '"v1"']);
    await expect(readTagged('A:u2:main', server(empty).ask)).rejects.toThrow('could not be read');
  });
});
