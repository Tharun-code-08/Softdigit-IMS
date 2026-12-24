import { useState } from 'react';
import { useEmployeeDocuments, useOpenDocument, type EmployeeDocument } from '@/hooks/use-employee-documents';
import { showActionError } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatDay } from '../data/dates';
import { dayOf } from '../job/job-text';
import { companyToday } from '../payroll/payroll-format';
import { Badge, Button, Card, CardTitle, EmptyState, Note } from '../ui/basics';
import { RowMenu } from '../ui/dialogs';
import { formatSize } from '../ui/FileField';
import { Loaded } from '../ui/page';
import { DataTable, type Column } from '../ui/table';
import { AddDocumentDialog, ChangeDocumentDialog, DeleteDocumentDialog, PictureDialog } from './DocumentDialogs';
import { documentName, endStatus, inOrder, kindText } from './document-text';

type Open = { window: 'add' } | { window: 'change' | 'delete'; document: EmployeeDocument } | { window: 'picture'; title: string; picture: Blob } | null;

function saveFile(file: Blob, name: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 0);
}

type Props = {
  employeeId: string;
  name: string;
  /** One's own documents are changed only by the Owner. */
  isOwn: boolean;
  canChange: boolean;
  hasLeft: boolean;
};

/** The tab "Documents" of one employee, for whoever may see ID numbers. Of somebody whose pay is hidden only the Owner sees it. */
export function DocumentsTab({ employeeId, name, isOwn, canChange, hasLeft }: Props) {
  const documents = useEmployeeDocuments(employeeId);
  const openDocument = useOpenDocument(employeeId);
  const [open, setOpen] = useState<Open>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const today = companyToday();
  const mayChange = canChange && !isOwn;
  const close = () => setOpen(null);

  async function show(entry: EmployeeDocument) {
    if (opening) return;
    setOpening(entry.id);
    try {
      const file = await openDocument(entry.id);
      // Without the title: the name can stand in the list of downloads of a computer that others use.
      if (entry.type === 'PDF') saveFile(file, `${kindText(entry.kind)}.pdf`);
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
            {row.deleted ? `Deleted by ${row.deleted.by ?? 'the system'} on ${formatDay(dayOf(row.deleted.at))}: ${row.deleted.reason}` : row.title ? kindText(row.kind) : null}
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
    { key: 'added', header: 'Added', width: 180, cell: (row) => <>{formatDay(dayOf(row.addedAt))}<span className="hr-foot block text-hr-muted">{row.addedBy}</span></> },
    {
      key: 'actions', header: <span className="sr-only">Actions</span>, width: 140, right: true,
      cell: (row) => (row.deleted ? <Badge status="deleted" /> : (
        <span className="inline-flex items-center">
          {/* The pressed one stays usable, or the browser takes the keyboard off it and closing the picture leads nowhere. */}
          <Button look="tertiary" size="small" disabled={opening !== null && opening !== row.id} aria-label={`${row.type === 'PDF' ? 'Save' : 'Open'} ${documentName(row)}`} onClick={() => void show(row)}>{row.type === 'PDF' ? 'Save' : 'Open'}</Button>
          {mayChange && <RowMenu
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

  const addButton = mayChange && <Button size="small" icon="plus" onClick={() => setOpen({ window: 'add' })}>Add document</Button>;
  const nobodyAdds = isOwn ? 'Only the Owner can add documents here.' : 'Nobody has added one.';
  return (
    <div className="flex flex-col gap-5">
      <Loaded query={documents}>
        {(rows) => rows && (rows.length === 0
          ? <EmptyState icon="file" title="No documents yet" body={mayChange ? 'Add an ID, an appointment letter or a certificate.' : nobodyAdds} action={addButton} />
          : (
            <>
              <Card><CardTitle action={addButton}>Documents</CardTitle></Card>
              <DataTable caption={`Documents of ${name}`} columns={columns} rows={inOrder(rows, hasLeft)} rowKey={(row) => row.id} />
              {hasLeft && mayChange && <Note icon="info">{name} has left, so the oldest documents come first. Nothing is deleted by itself: delete what is not needed any more.</Note>}
              <Note icon="shield">Only the Owner, HR and whoever the Owner lets see bank and ID numbers have this list. Opening a file is recorded in the change history.</Note>
            </>
          ))}
      </Loaded>
      {isOwn && <Note icon="info">This is your own record. Only the Owner can add, change or delete your documents.</Note>}
      {open?.window === 'add' && <AddDocumentDialog {...{ employeeId, name }} onClose={close} />}
      {open?.window === 'change' && <ChangeDocumentDialog employeeId={employeeId} document={open.document} onClose={close} />}
      {open?.window === 'delete' && <DeleteDocumentDialog employeeId={employeeId} document={open.document} onClose={close} />}
      {open?.window === 'picture' && <PictureDialog title={open.title} picture={open.picture} onClose={close} />}
    </div>
  );
}
