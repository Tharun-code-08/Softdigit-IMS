import { describe, expect, it } from 'vitest';
import { barAbove, OFFLINE_HR_WORDS, OFFLINE_WORDS } from './bar-above';
import type { NoticeItem } from './service-notices';

const notice = (key: string): NoticeItem => ({ key, tone: 'warn', heading: 'Heading', text: 'Text', meta: 'Updated' });
const notices = [notice('a'), notice('b')];

describe('the bar above the pages', () => {
  it('is not there while there is nothing to say', () => expect(barAbove({ isOnline: true, hrAlone: false, notices: [] })).toBeNull());

  it('says that the phone is offline before anything else', () => {
    expect(barAbove({ isOnline: false, hrAlone: false, notices })).toEqual({ kind: 'offline', text: OFFLINE_WORDS });
  });

  it('shows one notice at a time, and how many come after it', () => {
    expect(barAbove({ isOnline: true, hrAlone: false, notices })).toEqual({ kind: 'notice', notice: notices[0], more: 1 });
  });

  it('promises nothing that is saved or sent later to somebody who works only for HR, and shows them no notice', () => {
    expect(barAbove({ isOnline: false, hrAlone: true, notices })).toEqual({ kind: 'offline', text: OFFLINE_HR_WORDS });
    expect(barAbove({ isOnline: true, hrAlone: true, notices })).toBeNull();
  });
});
