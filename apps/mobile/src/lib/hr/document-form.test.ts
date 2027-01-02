import { describe, expect, it } from 'vitest';
import { deleteProblems, documentChange, documentFormOf, documentProblems, newDocument, newDocumentFields, newDocumentProblems } from './document-form';
import type { EmployeeDocument } from './document-types';

const licence: EmployeeDocument = { id: 'd1', version: 3, kind: 'ID_PROOF', title: 'Driving licence', endsOn: '2027-01-10', type: 'JPEG', size: 1, addedBy: null, addedAt: '2026-03-01T06:00:00.000Z', deleted: null };
const file = { uri: 'file:///scan.jpg', name: 'photo.jpg', type: 'image/jpeg', size: 86_016, label: 'Photo, 84 KB', isCopy: true };

describe('a new document', () => {
  it('needs a file and what it is, and an end date once it is asked for', () => {
    expect(newDocumentProblems(newDocument(null))).toEqual({ file: 'Choose a file.', kind: 'Choose what it is.' });
    expect(newDocumentProblems({ ...newDocument(null), file, kind: 'CONTRACT', endsOn: '' })).toEqual({ endsOn: 'Choose the end date.' });
    expect(newDocumentProblems({ ...newDocument(null), file, kind: 'CONTRACT' })).toEqual({});
  });

  it('that is an ID proof goes only with the Aadhaar number covered', () => {
    const proof = { ...newDocument(null), file, kind: 'ID_PROOF' as const };
    expect(newDocumentProblems(proof)).toEqual({ aadhaarCovered: 'Tick that the Aadhaar number is covered.' });
    expect(newDocumentProblems({ ...proof, aadhaarCovered: true })).toEqual({});
    expect(newDocumentFields({ ...proof, aadhaarCovered: true, title: ' Passport ' })).toEqual({ kind: 'ID_PROOF', title: 'Passport', aadhaarCovered: 'true' });
  });

  it('sends nothing that was not entered', () => {
    expect(newDocumentFields({ ...newDocument(null), file, kind: 'CONTRACT', title: '  ', aadhaarCovered: true })).toEqual({ kind: 'CONTRACT' });
    expect(newDocumentFields({ ...newDocument(null), file, kind: 'CONTRACT', endsOn: '2027-06-30' })).toEqual({ kind: 'CONTRACT', endsOn: '2027-06-30' });
  });

  it('in place of an old one has its kind and title, and asks for another end date, a file and the Aadhaar number', () => {
    expect(newDocument(licence)).toEqual({ file: null, kind: 'ID_PROOF', aadhaarCovered: false, title: 'Driving licence', endsOn: '' });
    expect(newDocument({ ...licence, title: null, endsOn: null })).toMatchObject({ title: '', endsOn: null });
  });
});

it('a change sends the title and the end date with the version, and empties a title', () => {
  expect(documentChange({ ...documentFormOf(licence), title: ' ', endsOn: null })).toEqual({ version: 3, title: null, endsOn: null });
  expect([documentProblems({ endsOn: '' }), documentProblems({ endsOn: null }), documentProblems({ endsOn: '2020-01-01' })]).toEqual([{ endsOn: 'Choose the end date.' }, {}, {}]);
});

it('deleting needs a reason', () => {
  expect([deleteProblems(' '), deleteProblems('Added twice')]).toEqual([{ reason: 'Write why. The reason stays in the list.' }, {}]);
});
