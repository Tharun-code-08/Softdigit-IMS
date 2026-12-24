import { refusal } from '../api/stand-in';
import { addDays, formatDay } from '../data/dates';
import * as sample from '../data/sample';
import { bankTextChanged, isIn, notReady } from './notice-text';
import type { Notice, NoticeDraft, NoticeState, NoticeText, PaperAnswer, PeopleFilter, PersonAnswer } from './notice-types';

/*
  The notice in memory. The texts are an example to see the pages with, not a text to give to staff.
*/
const ME = 'Suganya Natarajan';
const TODAY = sample.TODAY;

const ENGLISH = `# What we collect
Your name, your contact details, your days and times of work, and what we need to pay you.

# Why
To plan the work, to pay you, and to keep the registers that the law asks for.

# When you check in
The phone app sends the time, a photo and where you are at that moment. It does not follow you during the day.

# How long
Photos and places are deleted after 6 months. Registers stay as long as the law asks for.

# Who gets it
${sample.COMPANY} asks for your data. SoftDigit runs this software for us, and a hosting company stores the data.

# If you do not agree
Tell HR. We then find another way to note your days.`;
const TAMIL = `# நாங்கள் சேகரிப்பவை
உங்கள் பெயர், தொடர்பு விவரங்கள், வேலை நாட்கள் மற்றும் நேரம், சம்பளம் வழங்கத் தேவையான விவரங்கள்.

# ஏன்
வேலையைத் திட்டமிட, சம்பளம் வழங்க, சட்டம் கேட்கும் பதிவேடுகளை வைத்திருக்க.

# நீங்கள் ஒப்புக்கொள்ளவில்லை என்றால்
HR-இடம் சொல்லுங்கள். உங்கள் வேலை நாட்களைக் குறிக்க வேறு வழி செய்வோம்.`;
const BANK = `We use your bank account only to pay your salary. ${sample.COMPANY} and our bank see the number.`;
const BANK_TAMIL = 'உங்கள் வங்கிக் கணக்கைச் சம்பளம் செலுத்த மட்டுமே பயன்படுத்துகிறோம்.';

type Answer = { employeeId: string; noticeId: string; day: string; how: 'APP' | 'PAPER'; notice: 'READ' | 'NOT_AGREED' | null; bank: 'YES' | 'NO' | null };

let versions: Notice[];
let draft: NoticeDraft | null;
let answers: Answer[];
const staff = sample.employees();
const shopNames = new Map(sample.shops().map((shop) => [shop.id, shop.name]));

export function resetNotice(start: 'default' | 'nothing' = 'default') {
  versions = [];
  answers = [];
  draft = null;
  if (start === 'nothing') return;
  const texts = { textTamil: TAMIL, bankText: BANK, bankTextTamil: BANK_TAMIL, contactName: ME, contactReach: '+91 90000 00161' };
  versions = [
    { id: 'n1', version: 1, bankVersion: 1, from: '2026-09-01', publishedBy: ME, publishedAt: '2026-08-28T16:10', ...texts, text: ENGLISH.replace('6 months', '12 months') },
    { id: 'n2', version: 2, bankVersion: 1, from: '2026-12-01', publishedBy: ME, publishedAt: '2026-11-26T11:45', ...texts, text: ENGLISH },
  ];
  draft = { ...texts, text: ENGLISH, bankText: `${BANK} From April the salary goes through [[name of the payment service]].`, version: 1 };
  for (const [index, { id }] of staff.entries()) {
    answers.push({ employeeId: id, noticeId: 'n1', day: '2026-09-01', how: 'APP', notice: 'READ', bank: id === 'EMP-00013' ? 'NO' : id === 'EMP-00014' ? null : 'YES' });
    if (id === 'EMP-00012' || id === 'EMP-00014') continue;
    answers.push({ employeeId: id, noticeId: 'n2', day: `2026-12-0${(index % 4) + 1}`, how: id === 'EMP-00009' ? 'PAPER' : 'APP', notice: id === 'EMP-00006' ? 'NOT_AGREED' : 'READ', bank: null });
  }
}

/** The one with the latest first day that is not after today; of two the higher number. */
const started = () => versions.filter((notice) => notice.from <= TODAY).sort((a, b) => b.from.localeCompare(a.from) || b.version - a.version);
const coming = () => versions.find((notice) => notice.from > TODAY) ?? null;

export function notice(): NoticeState {
  const [current = null, ...earlier] = started();
  return { draft, current, coming: coming(), earlier };
}

export function saveDraft(text: NoticeText): NoticeDraft {
  draft = { ...text, textTamil: text.textTamil?.trim() || null, bankTextTamil: text.bankTextTamil?.trim() || null, version: (draft?.version ?? 0) + 1 };
  return draft;
}

export function publish(from: string): Notice {
  if (!draft) throw refusal('NOT_FOUND', 'There is no draft to publish.');
  if (coming()) throw refusal('NOTICE_COMING', 'A version is coming already. Take it back first.');
  if (Object.keys(notReady(draft)).length) throw refusal('NOTICE_NOT_FINISHED', 'The draft is not finished.');
  if (from < TODAY || from > addDays(TODAY, 365)) throw refusal('BAD_DAY', 'Choose a day from today up to one year ahead.', 'from');
  const before = versions.at(-1) ?? null;
  const { version: _saved, ...texts } = draft;
  const number = (before?.version ?? 0) + 1;
  const next: Notice = {
    ...texts, id: `n${number}`, version: number, from, publishedBy: ME, publishedAt: sample.NOW,
    bankVersion: (before?.bankVersion ?? 0) + (bankTextChanged(texts, before) ? 1 : 0),
  };
  versions.push(next);
  draft = null;
  return next;
}

export function takeBack(id: string): NoticeDraft {
  const next = coming();
  if (next?.id !== id) throw refusal('NOTICE_STARTED', 'This version has started. Publish a new one instead.');
  if (draft?.text.trim() || draft?.bankText.trim()) throw refusal('DRAFT_EXISTS', 'There is a draft already. Publish it or empty it first.');
  if (answers.some((answer) => answer.noticeId === id)) throw refusal('NOTICE_ANSWERED', 'Somebody has signed this version on paper already, so it stays.');
  versions = versions.filter((entry) => entry !== next);
  const { text, textTamil, bankText, bankTextTamil, contactName, contactReach } = next;
  draft = { text, textTamil, bankText, bankTextTamil, contactName, contactReach, version: 1 };
  return draft;
}

function personAnswer(employee: (typeof staff)[number]): PersonAnswer {
  const [current] = started();
  const noticeOf = (answer: Answer) => versions.find((entry) => entry.id === answer.noticeId)!;
  // Newest first. On the same day the one entered later counts.
  const own = answers.filter((answer) => answer.employeeId === employee.id).reverse().sort((a, b) => b.day.localeCompare(a.day));
  const read = own.filter((answer) => answer.notice);
  const now = read.find((answer) => answer.noticeId === current?.id);
  const last = now ?? read[0];
  const bank = own.find((answer) => answer.bank && noticeOf(answer).bankVersion === current?.bankVersion);
  return {
    employeeId: employee.id, name: employee.name, shop: shopNames.get(employee.shopId) ?? null,
    answer: now?.notice ?? null, version: last ? noticeOf(last).version : null, at: last?.day ?? null, how: last?.how ?? null, bank: bank?.bank ?? null,
  };
}

export const noticePeople = (filter: PeopleFilter | 'ALL') => staff.map(personAnswer).filter((person) => isIn(person, filter));

export function signedOnPaper({ employeeId, noticeId, notice: read, bank, signedOn }: PaperAnswer): PersonAnswer {
  const version = versions.find((entry) => entry.id === noticeId);
  const employee = staff.find((entry) => entry.id === employeeId);
  if (!version || !employee) throw refusal('NOT_FOUND', 'This version or employee does not exist.');
  const published = version.publishedAt.slice(0, 10);
  if (signedOn < published) throw refusal('SIGNED_TOO_EARLY', `Version ${version.version} was published on ${formatDay(published)}. Choose that day or a later one.`, 'signedOn');
  if (signedOn > TODAY) throw refusal('SIGNED_TOO_LATE', 'Choose today or an earlier day.', 'signedOn');
  answers.push({ employeeId, noticeId, day: signedOn, how: 'PAPER', notice: read ? 'READ' : null, bank });
  return personAnswer(employee);
}

resetNotice();
