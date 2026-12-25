import { useEffect, useState } from 'react';
import { useAddDocument, useChangeDocument, useDeleteDocument, useEmployeeDocuments, type DocumentKind, type EmployeeDocument } from '@/hooks/use-employee-documents';
import { showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorCode } from '@/lib/api-error';
import { useOpenedRecord } from '../job/opened-record';
import { NO_PROBLEM, saveProblem, type SaveProblem } from '../roster/save-problem';
import { Banner, Button, Note } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { Checkbox, DateField, SelectField, TextArea, TextField } from '../ui/fields';
import { FileField } from '../ui/FileField';
import { ACCEPTED_FILES, DOCUMENT_KINDS, documentName, fileProblem } from './document-text';

const AADHAAR = 'The first eight digits of an Aadhaar number are covered on this file.';

/** The store of the company has its limit, and it answers for every kind of file. */
const addProblem = (err: unknown): SaveProblem => (getApiErrorCode(err) === 'TENANT_QUOTA_EXCEEDED'
  ? { fields: {}, window: 'The storage of your company is full, so nothing was added. Delete files that are not needed, or ask the Owner for more storage.' }
  : saveProblem(err, ['file', 'kind', 'title', 'endsOn']));

/** A document without an end date is the usual case, so the date shows only when it is asked for. */
function EndDate({ endsOn, onChange, error }: { endsOn: string | null; onChange: (endsOn: string | null) => void; error?: string }) {
  return (
    <>
      <Checkbox showLabel label="It has an end date" checked={endsOn !== null} onChange={(on) => onChange(on ? '' : null)} />
      {endsOn !== null && <DateField label="End date" helper="The list shows it 30 days before." value={endsOn} onChange={onChange} error={error} />}
    </>
  );
}

export function AddDocumentDialog({ employeeId, name, onClose }: { employeeId: string; name: string; onClose: () => void }) {
  const add = useAddDocument(employeeId);
  // Pressing again after a broken connection adds nothing twice. With something else in the window it is another document.
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [file, setFile] = useState<File | null>(null);
  const [kind, setKind] = useState<DocumentKind | ''>('');
  const [title, setTitle] = useState('');
  const [endsOn, setEndsOn] = useState<string | null>(null);
  const [covered, setCovered] = useState(false);
  const [problem, setProblem] = useState(NO_PROBLEM);
  const change = <T,>(set: (value: T) => void) => (value: T) => { set(value); setKey(crypto.randomUUID()); setProblem(NO_PROBLEM); };

  async function submit() {
    const fields: Record<string, string> = {};
    if (!file) fields.file = 'Choose a file.';
    else if (fileProblem(file)) fields.file = fileProblem(file);
    if (!kind) fields.kind = 'Choose what it is.';
    if (endsOn === '') fields.endsOn = 'Choose the end date.';
    const uncovered = kind === 'ID_PROOF' && !covered ? 'Tick that the Aadhaar number is covered.' : '';
    setProblem({ fields, window: uncovered });
    if (!file || !kind || uncovered || Object.keys(fields).length > 0) return;
    try {
      await add.mutateAsync({ key, file, kind, ...(title.trim() && { title: title.trim() }), ...(endsOn && { endsOn }), ...(kind === 'ID_PROOF' && { aadhaarCovered: covered }) });
      showActionSuccess({ message: 'Document added' });
      onClose();
    } catch (err: unknown) {
      setProblem(addProblem(err));
    }
  }

  return (
    <Modal
      title="Add a document"
      subtitle={name}
      busy={add.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={add.isPending} onClick={onClose} /><Button type="submit" busy={add.isPending && 'Adding'}>Add document</Button></>}
    >
      <FileField label="File" helper="PDF, JPEG or PNG, up to 5 MB." accept={ACCEPTED_FILES} file={file} onChange={change((next: File | null) => { setFile(next); setCovered(false); })} error={problem.fields.file} />
      <SelectField label="What it is" placeholder="Choose one" value={kind} onChange={(value) => change(setKind)(value as DocumentKind)} options={DOCUMENT_KINDS} error={problem.fields.kind} />
      {kind === 'ID_PROOF' && <Checkbox showLabel label={AADHAAR} checked={covered} onChange={change(setCovered)} />}
      {kind === 'ID_PROOF' && <Note icon="info">Take another ID than Aadhaar if the person has one.</Note>}
      <TextField label="Title, if you want to add one" placeholder="Driving licence" maxLength={100} value={title} onChange={change(setTitle)} error={problem.fields.title} />
      <EndDate endsOn={endsOn} onChange={change(setEndsOn)} error={problem.fields.endsOn} />
      <Note icon="info">Do not add medical papers. These files are for the Owner, HR and whoever the Owner lets see bank and ID numbers.</Note>
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Modal>
  );
}

/** A window on one document of the list. */
function useDocumentWindow(employeeId: string, openedWith: EmployeeDocument, fields: readonly string[]) {
  const { refetch } = useEmployeeDocuments(employeeId);
  const { record: document, ...window } = useOpenedRecord(openedWith, fields, async () => {
    const { data, error } = await refetch();
    return { data: data?.find(({ id }) => id === openedWith.id), error };
  });
  return { document, ...window };
}

export function ChangeDocumentDialog({ employeeId, document: openedWith, onClose }: { employeeId: string; document: EmployeeDocument; onClose: () => void }) {
  const save = useChangeDocument(employeeId);
  const { document, errors, show, clear, refused, banner } = useDocumentWindow(employeeId, openedWith, ['title', 'endsOn']);
  // Only what was typed: after Reload the rest is as somebody else has made it.
  const [typed, setTyped] = useState<{ title?: string; endsOn?: string | null }>({});
  const { title, endsOn } = { title: document.title ?? '', endsOn: document.endsOn, ...typed };
  const type = (more: typeof typed) => { setTyped({ ...typed, ...more }); clear(); };

  async function submit() {
    if (endsOn === '') return show({ fields: { endsOn: 'Choose the end date.' }, window: '' });
    try {
      await save.mutateAsync({ id: document.id, version: document.version, title: title.trim() || null, endsOn });
      showActionSuccess({ message: 'Document changed' });
      onClose();
    } catch (err: unknown) {
      refused(err);
    }
  }

  return (
    <Modal
      title="Change title and end date"
      subtitle={documentName(document)}
      busy={save.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={save.isPending} onClick={onClose} /><Button type="submit" busy={save.isPending && 'Saving'}>Save</Button></>}
    >
      <TextField label="Title" maxLength={100} value={title} onChange={(value) => type({ title: value })} error={errors.title} />
      <EndDate endsOn={endsOn} onChange={(value) => type({ endsOn: value })} error={errors.endsOn} />
      {banner}
    </Modal>
  );
}

export function DeleteDocumentDialog({ employeeId, document: openedWith, onClose }: { employeeId: string; document: EmployeeDocument; onClose: () => void }) {
  const remove = useDeleteDocument(employeeId);
  const { document, errors, show, clear, refused, banner } = useDocumentWindow(employeeId, openedWith, ['reason']);
  const [reason, setReason] = useState('');

  async function submit() {
    if (!reason.trim()) return show({ fields: { reason: 'Write why. The reason stays in the list.' }, window: '' });
    try {
      await remove.mutateAsync({ id: document.id, version: document.version, reason: reason.trim() });
      showActionSuccess({ message: 'Document deleted' });
      onClose();
    } catch (err: unknown) {
      refused(err);
    }
  }

  return (
    <Modal
      title={`Delete ${documentName(document)}?`}
      subtitle="This cannot be undone."
      busy={remove.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={remove.isPending} onClick={onClose}>Keep it</CancelButton><Button type="submit" look="danger" busy={remove.isPending && 'Deleting'}>Delete document</Button></>}
    >
      <p className="hr-body">The file and its title go. The list keeps what kind it was, who added it, who deleted it and why. A copy can stay in a backup of the server until that backup is replaced.</p>
      <TextArea label="Reason" maxLength={500} value={reason} onChange={(value) => { setReason(value); clear(); }} error={errors.reason} />
      {banner}
    </Modal>
  );
}

/** A picture opens in the page: the desktop app has no new tabs. */
export function PictureDialog({ title, picture, onClose }: { title: string; picture: Blob; onClose: () => void }) {
  const [address, setAddress] = useState('');
  useEffect(() => {
    const made = URL.createObjectURL(picture);
    setAddress(made);
    return () => URL.revokeObjectURL(made);
  }, [picture]);
  return (
    <Modal wide title={title} subtitle="Opening it is recorded in the change history." onClose={onClose} footer={<Button look="secondary" onClick={onClose}>Close</Button>}>
      {address && <img src={address} alt={title} className="max-h-[60dvh] w-full rounded-hr-control object-contain" />}
    </Modal>
  );
}
