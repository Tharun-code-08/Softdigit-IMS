import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { describeError } from '@/lib/errors';
import { COMMENT_FILE, fileOf } from '@/lib/files/file-kinds';
import { RECORD_KINDS, type RecordKind } from '@/lib/kit/record-kind';
import {
  chosenAs, commentProblems, commentRequest, commentsOf, commentsPath, countOf, dataQuestion, deletedText, emptyComment, filePath, hasEarlier, isEmptyComment, isUnsure, isWhole, latestOf, MOST_FILES, MOST_LETTERS,
  openedAs, PAPER_BILL, paperBillOf, pendingOf, restoredComment, standOf, toComment, uploadProblem, wayOf, withComment, withFile, type CommentFile, type RecordComment,
} from './comments';

const MB = 1024 * 1024;
const ofServer = (file: string) => readFileSync(path.resolve(__dirname, '../../../api/src', file), 'utf8');

const photo = (id: string, more: Partial<CommentFile> = {}): CommentFile => ({ id, key: `key-${id}`, name: `${id}.jpg`, size: 1200, state: 'READY', preview: 'image', ...more });
const comment = (id: string, more: Partial<RecordComment> = {}): RecordComment => ({
  id, source: 'RECORD', author: { id: 'ravi', name: 'Ravi' }, body: 'Two boxes came wet.', createdAt: '2027-01-03T04:42:00.000Z', deleted: null, canDelete: true, files: [], ...more,
});

describe('the limits', () => {
  it('are those of the server', () => {
    const rules = ofServer('common/record-comments/file-rules.ts');
    expect(rules).toContain(`MAX_FILES = ${MOST_FILES};`);
    expect(rules).toContain(`MAX_FILE_BYTES = ${COMMENT_FILE.most / MB} * 1024 * 1024;`);
    expect(ofServer('modules/record-comments/record-comments.dto.ts')).toContain(`@MaxLength(${MOST_LETTERS})`);
  });
});

describe('where comments stand', () => {
  it('is below the address of the record', () => {
    expect(commentsPath({ kind: 'supplier-return', id: 'r1' })).toBe('/returns/supplier/r1/comments');
    expect(filePath({ kind: 'stock-count', id: 's1' }, 'c1', 'f1')).toBe('/stocktakes/s1/comments/c1/files/f1');
  });

  it('is not known for every kind, and for two of them only to a newer server', () => {
    const kinds = Object.keys(RECORD_KINDS) as RecordKind[];
    expect(kinds.filter((kind) => commentsOf(kind)?.needs).sort()).toEqual(['damage-report', 'supplier-bill']);
    expect([commentsOf('customer'), commentsOf('invoice')]).toEqual([null, null]);
  });
});

describe('what is written', () => {
  const files = [{ key: 'a', name: 'photo-1.jpg', size: 3 }, { key: 'b', name: 'document-1.pdf', size: 4 }];

  it('needs words or a file', () => {
    expect([commentProblems(emptyComment()), commentProblems({ ...emptyComment(), body: '  ' })]).toEqual(Array(2).fill({ body: 'Write something or attach a file.' }));
    expect([commentProblems({ ...emptyComment(), body: 'Wet' }), commentProblems({ ...emptyComment(), files })]).toEqual([{}, {}]);
  });

  it('goes without what is not filled in', () => {
    expect(commentRequest({ body: ' Wet ', files: [] })).toEqual({ body: 'Wet', files: [] });
    expect(commentRequest({ body: ' ', files })).toEqual({ files });
  });

  it('comes back with the files that the phone still has, and with the names of the others', () => {
    const kept = JSON.parse(JSON.stringify({ body: 'Wet', files, lost: ['photo-0.jpg'] })) as unknown;
    expect(restoredComment(emptyComment(), kept, () => true)).toEqual({ body: 'Wet', files, lost: ['photo-0.jpg'] });
    expect(restoredComment(emptyComment(), kept, (key) => key === 'b')).toEqual({ body: 'Wet', files: [files[1]], lost: ['photo-0.jpg', 'photo-1.jpg'] });
    // A draft of nothing but files that are gone is none.
    expect(isEmptyComment(restoredComment(emptyComment(), { files }, () => false))).toBe(true);
    expect(restoredComment(emptyComment(), 'broken', () => true)).toEqual(emptyComment());
  });

  it('is asked about before much of it goes over mobile data', () => {
    expect(dataQuestion([5 * MB])).toBeNull();
    expect(dataQuestion([4 * MB, 8 * MB])?.title).toBe('Send 12.0 MB over mobile data?');
  });
});

describe('the thread', () => {
  it('is read from the server with a stand-in for what an older one leaves out', () => {
    expect(toComment({ id: 'c1', files: [{ id: 'f1', key: 'k1', name: 'a.xlsx', size: null, state: 'NEW', preview: 'sheet' }] })).toEqual({
      id: 'c1', source: 'RECORD', author: { id: '', name: 'Someone' }, body: null, createdAt: '', deleted: null, canDelete: false, files: [{ id: 'f1', key: 'k1', name: 'a.xlsx', size: null, state: 'PENDING', preview: null }],
    });
  });

  it('shows the latest ten', () => {
    const many = Array.from({ length: 12 }, (_, at) => comment(`c${at}`));
    expect([hasEarlier(many), hasEarlier(many.slice(2))]).toEqual([true, false]);
    expect(latestOf(many, false).map(({ id }) => id)).toEqual(many.slice(2).map(({ id }) => id));
    expect(latestOf(many, true)).toHaveLength(12);
  });

  it('counts what is not deleted, and says who deleted the rest', () => {
    const deleted = { at: '2027-01-03T04:42:00.000Z', byName: 'Meena' };
    expect(countOf([comment('a'), comment('b', { deleted })])).toBe(1);
    expect(deletedText(deleted)).toBe('Deleted by Meena, 3 Jan 2027, 10:12');
  });

  it('takes a new comment at its end, and one that it has in its place', () => {
    const [a, b] = [comment('a'), comment('b')];
    expect(withComment([a], b)).toEqual([a, b]);
    expect(withComment([a, b], { ...a, body: 'Dry' }).map(({ body }) => body)).toEqual(['Dry', b.body]);
    const sent = withFile([comment('a', { files: [photo('f1', { state: 'PENDING' }), photo('f2', { state: 'PENDING' })] })], 'a', photo('f1'));
    expect(sent[0].files.map(({ state }) => state)).toEqual(['READY', 'PENDING']);
  });

  it('says that a comment is there with its files only when each of them has arrived', () => {
    const made = comment('a', { files: [photo('f1', { state: 'PENDING' }), photo('f2', { state: 'PENDING' })] });
    const now = (files: CommentFile[]) => [comment('a', { files })];
    expect(isWhole(now([photo('f1'), photo('f2')]), made)).toBe(true);
    // One is still on its way, one was deleted meanwhile, the comment was deleted, and nothing was read.
    expect([now([photo('f1'), photo('f2', { state: 'PENDING' })]), now([photo('f1')]), [comment('b')], []].map((thread) => isWhole(thread, made))).toEqual(Array(4).fill(false));
  });

  it('says what became of a file', () => {
    const thread = [comment('a', { files: [photo('f1'), photo('f2', { state: 'PENDING' })] })];
    expect([standOf(thread, 'a', 'f1'), standOf(thread, 'a', 'f2'), standOf(thread, 'a', 'f3'), standOf(thread, 'b', 'f1'), standOf([], 'a', 'f1')]).toEqual(['ready', 'pending', 'gone', 'gone', 'gone']);
  });
});

describe('a file', () => {
  const bytes = new Uint8Array([1]);

  it('is opened as what the server found in it, whatever its name says', () => {
    expect(openedAs(photo('f'), fileOf('scan.jpg', bytes)).mimeType).toBe('image/jpeg');
    expect(openedAs(photo('f'), fileOf('scan.webp', bytes)).mimeType).toBe('image/webp');
    expect(openedAs(photo('f', { preview: 'pdf' }), fileOf('slip', bytes))).toMatchObject({ name: 'slip.pdf', mimeType: 'application/pdf' });
    expect(openedAs(photo('f', { preview: null }), fileOf('list.xlsx', bytes))).toEqual(fileOf('list.xlsx', bytes));
    // The server has found no picture and no PDF in these.
    expect(['scan.jpg', 'bill.pdf'].map((name) => openedAs(photo('f', { preview: null }), fileOf(name, bytes)).mimeType)).toEqual(Array(2).fill('application/octet-stream'));
    expect([photo('f'), photo('f', { preview: 'pdf' }), photo('f', { preview: null })].map(wayOf)).toEqual(['Open', 'Open', 'Share or save']);
  });

  it('that has not arrived says so, and its author can do something about it', () => {
    const mine = { isMine: true, isHeld: false };
    expect(pendingOf('a.jpg', { ...mine, upload: { state: 'sending', problem: null }, isHeld: true })).toMatchObject({ text: 'Uploading…', does: null });
    expect(pendingOf('a.jpg', { ...mine, upload: { state: 'waiting', problem: null }, isHeld: true }).does).toBeNull();
    expect(pendingOf('a.jpg', { ...mine, upload: { state: 'failed', problem: 'No signal.' }, isHeld: true })).toEqual({ text: 'Not uploaded. No signal.', isWrong: true, does: 'again' });
    expect(pendingOf('a.jpg', { ...mine, isHeld: true }).does).toBe('again');
    expect(pendingOf('a.jpg', mine)).toEqual({ text: 'Not uploaded, choose the file again', isWrong: true, does: 'choose' });
    // This app picks no list from Excel for a comment.
    expect(pendingOf('a.xlsx', mine).does).toBeNull();
    expect(pendingOf('a.jpg', { isMine: false, isHeld: false })).toEqual({ text: 'Not uploaded yet', isWrong: false, does: null });
  });

  it('is picked again as what it was', () => {
    expect(['a.JPG', 'a.jpeg', 'a.png', 'a.pdf', 'a.zip', 'a'].map(chosenAs)).toEqual(['photo', 'photo', 'photo', 'pdf', null, null]);
  });
});

describe('a file that did not arrive', () => {
  const answered = (status: number, error: object) => describeError({ response: { status, data: { success: false, error } } });

  it('is explained in plain words', () => {
    const off = answered(503, { code: 'ATTACHMENTS_NOT_SET_UP', message: 'Files cannot be attached yet. Your comment can still be sent.', requestId: 'req-1' });
    expect(off.message).toContain('req-1');
    expect(uploadProblem(off)).toBe('Files cannot be attached yet. Your comment can still be sent.');
    expect(uploadProblem(answered(429, { code: 'TENANT_QUOTA_EXCEEDED', message: 'Storage quota exceeded' }))).toBe('Your workspace’s storage is full.');
    expect(uploadProblem(answered(400, { code: 'FILE_TOO_LARGE', message: 'A file can be up to 15 MB.' }))).toBe('A file can be up to 15 MB.');
  });

  it('is looked for in the thread when nobody knows what became of it', () => {
    const lost = describeError({ isAxiosError: true, message: 'Network Error' });
    expect([lost, answered(502, {}), answered(404, {})].map(isUnsure)).toEqual([true, true, true]);
    expect([answered(503, { code: 'ATTACHMENTS_NOT_SET_UP' }), answered(429, {}), answered(400, {}), answered(403, {})].map(isUnsure)).toEqual(Array(4).fill(false));
  });
});

describe('the paper of a bill', () => {
  const paper = (id: string, files: CommentFile[], more: Partial<RecordComment> = {}) => comment(id, { body: PAPER_BILL, files, ...more });

  it('is the newest one that has arrived', () => {
    const thread = [paper('a', [photo('old')]), paper('b', [photo('new')]), comment('c', { files: [photo('other')] }), paper('d', [photo('late', { state: 'PENDING' })])];
    expect(paperBillOf(thread)?.file.id).toBe('new');
    expect(paperBillOf(thread)?.comment.id).toBe('b');
  });

  it('is one on its way while there is no other, and none that was deleted', () => {
    const deleted = { at: '2027-01-03T04:42:00.000Z', byName: 'Meena' };
    expect(paperBillOf([paper('d', [photo('late', { state: 'PENDING' })])])?.file.id).toBe('late');
    expect([paperBillOf([]), paperBillOf([comment('c', { files: [photo('other')] })]), paperBillOf([paper('a', [], { deleted })]), paperBillOf([paper('a', [photo('f')], { source: 'APPROVAL' })])]).toEqual([null, null, null, null]);
  });
});
