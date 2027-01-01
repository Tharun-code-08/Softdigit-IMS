import { useRef } from 'react';
import { HrDateField, HrReasonField, HrTextField, HrYesNoField } from '@/components/hr/HrFields';
import { HrScanField } from '@/components/hr/HrFileField';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrSheetText } from '@/components/hr/HrSheet';
import { SelectField } from '@/components/SelectField';
import { showToast } from '@/components/Toast';
import type { HrSender } from '@/hooks/use-hr-answers';
import { documentsPath, readDocument } from '@/hooks/use-hr-documents';
import { useHrForm } from '@/hooks/use-hr-form';
import { useHrScan } from '@/hooks/use-hr-scan';
import { describeError } from '@/lib/errors';
import { deleteProblems, documentChange, documentFormOf, documentProblems, newDocument, newDocumentFields, newDocumentProblems, type DocumentForm, type NewDocumentForm } from '@/lib/hr/document-form';
import { documentName, DOCUMENT_KINDS, DOCUMENT_TEXT } from '@/lib/hr/document-text';
import type { DocumentKind, EmployeeDocument } from '@/lib/hr/document-types';
import { formWith, UPLOAD_MS } from '@/lib/hr/pick-file';
import { STILL_SENDING } from '@/lib/hr/save-problem';
import { requestKeyFor, type RequestKey } from '@/lib/request-key';
import { newSaveKey } from '@/lib/save-key';

/** The windows of a paper in a staff record. The website's features/hr/documents/DocumentDialogs. */

const MOST_TITLE = 100;

/** A document without an end date is the usual case, so the date shows only when it is asked for. */
function EndDate({ value, onChange, error }: { value: string | null; onChange: (endsOn: string | null) => void; error?: string }) {
  return (
    <>
      <HrYesNoField label="It has an end date" value={value !== null} onChange={(isOn) => onChange(isOn ? '' : null)} />
      {value !== null ? <HrDateField label="End date" hint="The list shows it 30 days before." value={value} onChange={onChange} error={error} /> : null}
    </>
  );
}

/** `replaces`: the old one, which is still there afterwards. */
export function HrAddDocumentSheet({ employeeId, name, replaces, sender, onAdded, onClose }: { employeeId: string; name: string; replaces: EmployeeDocument | null; sender: HrSender; onAdded: () => void; onClose: () => void }) {
  const form = useHrForm<NewDocumentForm>({ start: newDocument(replaces), isTakenOnce: true });
  const { values, problem: { fields: errors } } = form;
  // On another file the number may not be covered.
  const scan = useHrScan({ value: values.file, onChange: (file) => form.set({ file, aadhaarCovered: false }), error: errors.file });
  const lastKey = useRef<RequestKey | null>(null);

  const save = () =>
    form.submit(newDocumentProblems(values), async () => {
      const { file } = values;
      if (!file) return;
      const fields = newDocumentFields(values);
      // For a key that it knows the server gives back what is there, so anything else in the window needs another one.
      const request = requestKeyFor(lastKey.current, { ...fields, uri: file.uri, size: file.label }, newSaveKey);
      lastKey.current = request;
      try {
        const sent = await sender.send<EmployeeDocument>(['new'], { path: documentsPath(employeeId), body: await formWith(file, { ...fields, key: request.key }), timeoutMs: UPLOAD_MS });
        if (!sent) return STILL_SENDING;
      } catch (error) {
        if (describeError(error).code === 'TENANT_QUOTA_EXCEEDED') return DOCUMENT_TEXT.storageFull;
        throw error;
      }
      showToast('Document added');
      onAdded();
    });

  return (
    <HrFormSheet title={replaces ? `Replace ${documentName(replaces)}` : 'Add a document'} subtitle={name} form={form} label="Add document" onSave={() => void save()} onClose={onClose}>
      {replaces ? <HrSheetText>Add the new one first. After that you can delete the old one, or keep both.</HrSheetText> : null}
      <HrScanField scan={scan} disabled={form.sending} />
      <SelectField label="What it is" placeholder="Choose one" value={values.kind} onChange={(kind) => form.set({ kind: kind as DocumentKind })} options={[...DOCUMENT_KINDS]} error={errors.kind} />
      {values.kind === 'ID_PROOF' ? (
        <>
          <HrYesNoField label={DOCUMENT_TEXT.aadhaar} {...form.field('aadhaarCovered')} />
          <HrSheetText>{DOCUMENT_TEXT.otherId}</HrSheetText>
        </>
      ) : null}
      <HrTextField label="Title, if you want to add one" placeholder="Driving licence" maxLength={MOST_TITLE} {...form.field('title')} />
      <EndDate {...form.field('endsOn')} />
      <HrSheetText>{DOCUMENT_TEXT.noMedical}</HrSheetText>
    </HrFormSheet>
  );
}

type Props = { employeeId: string; document: EmployeeDocument; sender: HrSender; onClose: () => void };

export function HrChangeDocumentSheet({ employeeId, document: opened, sender, onClose }: Props) {
  const form = useHrForm<DocumentForm>({ start: documentFormOf(opened), isTakenOnce: true, read: async () => documentFormOf(await readDocument(employeeId, opened.id)), fields: ['title', 'endsOn'] });
  const { values } = form;

  const save = () =>
    form.submit(documentProblems(values), async () => {
      if (!(await sender.send([opened.id], { method: 'PATCH', path: documentsPath(employeeId, opened.id), body: documentChange(values) }))) return STILL_SENDING;
      showToast('Document changed');
      onClose();
    });

  return (
    <HrFormSheet title="Change title and end date" subtitle={documentName(values.document)} form={form} label="Save" onSave={() => void save()} onClose={onClose}>
      <HrTextField label="Title" maxLength={MOST_TITLE} {...form.field('title')} />
      <EndDate {...form.field('endsOn')} />
    </HrFormSheet>
  );
}

/** `reason`: what stands there already, such as after a newer one was added. */
export function HrDeleteDocumentSheet({ employeeId, document: opened, reason: start = '', sender, onClose }: Props & { reason?: string }) {
  const form = useHrForm<{ document: EmployeeDocument; reason: string }>({
    start: { document: opened, reason: start }, isTakenOnce: true, read: async () => ({ document: await readDocument(employeeId, opened.id), reason: start }), fields: ['reason'],
  });
  const { document, reason } = form.values;

  const remove = () =>
    form.submit(deleteProblems(reason), async () => {
      if (!(await sender.send([opened.id], { path: `${documentsPath(employeeId, opened.id)}/delete`, body: { version: document.version, reason: reason.trim() } }))) return STILL_SENDING;
      showToast('Document deleted');
      onClose();
    });

  return (
    <HrFormSheet title={`Delete ${documentName(document)}?`} subtitle="This cannot be undone." form={form} label="Delete document" danger onSave={() => void remove()} onClose={onClose}>
      <HrSheetText>{DOCUMENT_TEXT.deleting}</HrSheetText>
      <HrReasonField hint="It stays in the list." {...form.field('reason')} />
    </HrFormSheet>
  );
}
