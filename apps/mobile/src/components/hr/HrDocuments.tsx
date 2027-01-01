import { useState } from 'react';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { HrAddDocumentSheet, HrChangeDocumentSheet, HrDeleteDocumentSheet } from '@/components/hr/HrDocumentSheets';
import { HrEmployeeHead } from '@/components/hr/HrEmployeePage';
import { HrFoldedRow } from '@/components/hr/HrList';
import { HrLocked, HrNoScreenshots, HrNotUpToDate, HrText } from '@/components/hr/HrParts';
import { HrPictureSheet } from '@/components/hr/HrPicture';
import { Button, EmptyState } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrSender } from '@/hooks/use-hr-answers';
import { DOCUMENTS_CHANGED, useEmployeeDocuments, useOpenDocument } from '@/hooks/use-hr-documents';
import { isInSight, useForgetOutOfSight } from '@/hooks/use-out-of-sight';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { getApiErrorMessage } from '@/lib/api-error';
import { companyToday } from '@/lib/hr/clock';
import { REPLACED } from '@/lib/hr/document-form';
import { aboutDocument, documentFacts, documentName, DOCUMENT_TEXT, endStatus, inOrder, leftText } from '@/lib/hr/document-text';
import type { EmployeeDocument } from '@/lib/hr/document-types';
import { hasLeft, PAY_HIDDEN_NOTE, recordRights } from '@/lib/hr/employee-record';
import type { Employee } from '@/lib/hr/employee-types';
import type { HrFile } from '@/lib/hr/file-kinds';
import { useAuthStore } from '@/store/authStore';

type Asking =
  | { what: 'ADD'; replaces: EmployeeDocument | null }
  | { what: 'CHANGE'; document: EmployeeDocument }
  | { what: 'DELETE'; document: EmployeeDocument; reason?: string }
  | { what: 'PICTURE'; title: string; file: HrFile };

/** The papers of one person, for whoever may see ID numbers. Of somebody whose pay is hidden only the Owner sees them. The website's DocumentsTab. */
export function HrDocuments({ employee }: { employee: Employee }) {
  const { id, name } = employee;
  const user = useAuthStore((s) => s.user);
  const { isOwn, isPayHidden, canEdit, canSeeBank } = recordRights(employee, useHrRights(), user);
  const readOnly = useReadOnlyPlan();
  const query = useEmployeeDocuments(id, canSeeBank);
  const sender = useHrSender(DOCUMENTS_CHANGED);
  const { opening, open } = useOpenDocument(id);
  const [asking, setAsking] = useState<Asking | null>(null);
  const close = () => setAsking(null);
  // A scan was opened with a code. What is typed in the other windows stays.
  useForgetOutOfSight(() => setAsking((now) => (now?.what === 'PICTURE' ? null : now)));
  const { data: documents } = query;
  const mayChange = canEdit && !isOwn && !readOnly;
  const left = hasLeft(employee, companyToday());

  async function show(document: EmployeeDocument) {
    const file = await open(document);
    if (file && isInSight()) setAsking({ what: 'PICTURE', title: documentName(document), file });
  }
  const add = () => setAsking({ what: 'ADD', replaces: null });

  return (
    <>
      <HrNoScreenshots />
      <HrEmployeeHead employee={employee} isLink />
      {isPayHidden ? <HrLocked>{PAY_HIDDEN_NOTE}</HrLocked> : null}
      {!canSeeBank ? null : documents === undefined ? (
        query.isError ? <ErrorState message={getApiErrorMessage(query.error, 'Could not load the documents.')} onRetry={() => void query.refetch()} /> : <DetailSkeleton />
      ) : documents === null ? <EmptyState icon="document-outline" title="Documents are not switched on" message="Once they are switched on for your company, the papers of this person are kept here." /> : (
        <>
          <HrNotUpToDate query={query} />
          {documents.length === 0
            ? <EmptyState icon="document-outline" title={DOCUMENT_TEXT.none} message={mayChange ? DOCUMENT_TEXT.addSome : isOwn ? DOCUMENT_TEXT.onlyOwnerAdds : DOCUMENT_TEXT.nobodyAdded} />
            : <Documents documents={inOrder(documents, left)} mayChange={mayChange} opening={opening} onOpen={(document) => void show(document)} onAsk={setAsking} />}
          {mayChange ? <Button label="Add document" icon="add" disabled={sender.busy} onPress={add} /> : null}
          {left && mayChange && documents.length > 0 ? <HrText tone="muted">{leftText(name)}</HrText> : null}
          <HrText tone="muted">{DOCUMENT_TEXT.whoSees}</HrText>
          {isOwn ? <HrLocked>{DOCUMENT_TEXT.own}</HrLocked> : null}
          {canEdit && !isOwn && readOnly ? <HrLocked>Your workspace is read-only. Documents can still be opened.</HrLocked> : null}
        </>
      )}

      {asking?.what === 'ADD' ? (
        <HrAddDocumentSheet
          employeeId={id}
          name={name}
          replaces={asking.replaces}
          sender={sender}
          // The old one goes only when that is said, with its reason.
          onAdded={() => setAsking(asking.replaces && { what: 'DELETE', document: asking.replaces, reason: REPLACED })}
          onClose={close}
        />
      ) : null}
      {asking?.what === 'CHANGE' ? <HrChangeDocumentSheet employeeId={id} document={asking.document} sender={sender} onClose={close} /> : null}
      {asking?.what === 'DELETE' ? <HrDeleteDocumentSheet employeeId={id} document={asking.document} reason={asking.reason} sender={sender} onClose={close} /> : null}
      {asking?.what === 'PICTURE' ? <HrPictureSheet title={asking.title} note={DOCUMENT_TEXT.recorded} file={asking.file} onClose={close} /> : null}
    </>
  );
}

function Documents({ documents, mayChange, opening, onOpen, onAsk }: {
  documents: readonly EmployeeDocument[];
  mayChange: boolean;
  /** The id of the one that is on its way. */
  opening: string | null;
  onOpen: (document: EmployeeDocument) => void;
  onAsk: (asking: Asking) => void;
}) {
  const today = companyToday();
  return documents.map((document) => {
    const { id, deleted } = document;
    const name = documentName(document);
    const ends = endStatus(document, today);
    const action = (label: string, asking: Asking) => <Button label={label} variant="secondary" size="sm" fullWidth={false} accessibilityLabel={`${label}: ${name}`} onPress={() => onAsk(asking)} />;
    return (
      <HrFoldedRow key={id} title={name} text={aboutDocument(document)} statuses={deleted ? ['deleted'] : ends ? [ends] : []} facts={documentFacts(document)}>
        {deleted ? null : (
          <>
            <Button label="Open" icon="eye-outline" size="sm" fullWidth={false} loading={opening === id} disabled={opening !== null} accessibilityLabel={`Open ${name}`} onPress={() => onOpen(document)} />
            {mayChange ? (
              <>
                {action('Change title and end date', { what: 'CHANGE', document })}
                {action('Replace', { what: 'ADD', replaces: document })}
                {action('Delete', { what: 'DELETE', document })}
              </>
            ) : null}
          </>
        )}
      </HrFoldedRow>
    );
  });
}
