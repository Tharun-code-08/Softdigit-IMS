import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

const SRC = join(__dirname, '..', '..', '..');

/**
 * Who reads leads or deals straight from the database. A record in the Bin must not come out anywhere, so a reader
 * either uses `visibleLeads`, `visibleDeals`, `binned` or `OPEN_LEAD`, or says `deletedAt`, or stands here with the reason.
 */
const KNOWN: Record<string, string> = {
  'modules/crm/access/crm-access.ts': 'the rule itself',
  'modules/crm/erasure/erasure.service.ts': 'a person who asks to be deleted is deleted in the Bin too',
  'modules/crm/inbox/chat-desk.service.ts': 'opens a chat for the lead a form made in the same transaction',
  'modules/crm/reports/crm-dashboard.service.ts': 'counts and exports what LeadsService.where gives it',
  'modules/crm/imports/crm-import.service.ts': 'taking an import back: a deleted lead was worked on, so it stays, and its person with it',
  'modules/crm/leads/lead-assignment.ts': 'whose turn it is: a lead that was deleted later was given all the same',
  'modules/crm/people/same-person.ts': 'which contact a colleague works with already',
  'modules/crm/reports/report-defs.ts': 'narrows what crm-reports.service gives it',
  'modules/crm/site-chat/public-chat.service.ts': 'whether a contact it has just made is used: by a deleted lead counts too',
  'modules/record-comments/cleanup.service.ts': 'the comments of a deleted lead wait with it',
  'modules/record-comments/record-access.ts': 'locks a lead that was found visible just before',
};

const files = (folder: string): string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((one) => (one.isDirectory() ? files(join(folder, one.name)) : one.name.endsWith('.ts') && !one.name.endsWith('.spec.ts') ? [join(folder, one.name)] : []));

const READS = /\bcrm(Lead|Deal)\.(find|count|group|aggregate)|(FROM|JOIN) crm_(leads|deals)\b|\b(leads|deals): \{ (some|none|every)\b/;
const MINDS = /visibleLeads|visibleDeals|binned|OPEN_LEAD|deletedAt|deleted_at/;

describe('who reads leads and deals', () => {
  const readers = files(SRC).filter((path) => READS.test(readFileSync(path, 'utf8')));
  const name = (path: string) => relative(SRC, path).replace(/\\/g, '/');

  it('leaves out what is in the Bin, or says why not', () => {
    const careless = readers.filter((path) => !MINDS.test(readFileSync(path, 'utf8'))).map(name);
    expect(careless.filter((one) => !(one in KNOWN))).toEqual([]);
  });

  it('knows no reader that is gone', () => {
    expect(Object.keys(KNOWN).filter((one) => !readers.map(name).includes(one))).toEqual([]);
  });
});
