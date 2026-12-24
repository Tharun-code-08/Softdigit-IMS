import { useState } from 'react';
import { showActionError } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatDay } from '../data/dates';
import { ownRecordNote } from '../employees/form-link';
import { Badge, Button, Card, CardTitle, EmptyState, Note } from '../ui/basics';
import { RowMenu } from '../ui/dialogs';
import { formatSize } from '../ui/FileField';
import { Loaded } from '../ui/page';
import { DataTable, type Column } from '../ui/table';
import { AddDocumentDialog, ChangeDocumentDialog, DeleteDocumentDialog, PictureDialog } from './DocumentDialogs';
import { documentName, endStatus, kindText } from './document-text';
import type { EmployeeDocument } from './document-types';
import { openDocument, useDocuments } from './use-documents';

type Open = { window: 'add' } | { window: 'change' | 'delete'; document: EmployeeDocument } | { window: 'picture'; title: string; picture: Blob } | null;

function saveFile(file: Blob, name: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 0);
}

/** The tab "Documents" of one employee. Only the Owner and HR ever see it. `canChange` is false on one's own record: only the Owner changes that. */
export function DocumentsTab({ employeeId, name, today, canChange }: { employeeId: string; name: string; today: string; canChange: boolean }) {
  const documents = useDocuments(employeeId);
  const [open, setOpen] = useState<Open>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const close = () => setOpen(null);

  async function show(entry: EmployeeDocument) {
    setOpening(entry.id);
    try {
      const file = await openDocument(employeeId, entry.id);
      if (entry.type === 'PDF') saveFile(file, `${documentName(entry)}.pdf`);
      else setOpen({ window: 'picture', title: documentName(entry), picture: file });
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Could not open the document') });
    } finally {
      setOpening(null);
    }
  }

  const columns: Column<EmployeeDocument>[] = [
    {
      key: 'document', header: 'Document',
      cell: (row) => (
        <>
          <span className="hr-sub-strong block">{documentName(row)}</span>
          <span className="hr-foot block text-hr-muted">
            {row.deleted ? `Deleted by ${row.deleted.by ?? 'the system'} on ${formatDay(row.deleted.at.slice(0, 10))}: ${row.deleted.reason}` : row.title ? kindText(row.kind) : null}
          </span>
        </>
      ),
    },
    {
      key: 'ends', header: 'End date', width: 160,
      cell: (row) => {
        const status = endStatus(row, today);
        return row.endsOn && !row.deleted ? <span className="flex flex-col items-start gap-1">{formatDay(row.endsOn)}{status && <Badge status={status} />}</span> : <span className="text-hr-muted">None</span>;
      },
    },
    { key: 'file', header: 'File', width: 110, cell: (row) => <span className="text-hr-muted">{row.type}, {formatSize(row.size)}</span> },
    { key: 'added', header: 'Added', width: 180, cell: (row) => <>{formatDay(row.addedAt.slice(0, 10))}<span className="hr-foot block text-hr-muted">{row.addedBy}</span></> },
    {
      key: 'actions', header: <span className="sr-only">Actions</span>, width: 140, right: true,
      cell: (row) => (row.deleted ? <Badge status="deleted" /> : (
        <span className="inline-flex items-center">
          <Button look="tertiary" size="small" disabled={opening !== null} aria-label={`${row.type === 'PDF' ? 'Save' : 'Open'} ${documentName(row)}`} onClick={() => void show(row)}>{row.type === 'PDF' ? 'Save' : 'Open'}</Button>
          {canChange && <RowMenu
            name={documentName(row)}
            items={[
              { label: 'Change title and end date', icon: 'edit', onSelect: () => setOpen({ window: 'change', document: row }) },
              { label: 'Delete', icon: 'close', danger: true, onSelect: () => setOpen({ window: 'delete', document: row }) },
            ]}
          />}
        </span>
      )),
    },
  ];

  const addButton = canChange && <Button size="small" icon="plus" onClick={() => setOpen({ window: 'add' })}>Add document</Button>;
  return (
    <>
      <Loaded query={documents}>
        {(rows) => (rows.length === 0
          ? <EmptyState icon="file" title="No documents yet" body={canChange ? 'Add an ID, an appointment letter or a certificate.' : 'Only the Owner can add documents here.'} action={addButton} />
          : (
            <>
              <Card><CardTitle action={addButton}>Documents</CardTitle></Card>
              <DataTable caption={`Documents of ${name}`} columns={columns} rows={rows} rowKey={(row) => row.id} />
              <Note icon="shield">Only the Owner and HR see this list. Opening a file is recorded in the change history.</Note>
            </>
          ))}
      </Loaded>
      {!canChange && <Note icon="info">{ownRecordNote(true)}</Note>}
      {open?.window === 'add' && <AddDocumentDialog {...{ employeeId, name }} onClose={close} />}
      {open?.window === 'change' && <ChangeDocumentDialog employeeId={employeeId} document={open.document} onClose={close} />}
      {open?.window === 'delete' && <DeleteDocumentDialog employeeId={employeeId} document={open.document} onClose={close} />}
      {open?.window === 'picture' && <PictureDialog title={open.title} picture={open.picture} onClose={close} />}
    </>
  );
}
