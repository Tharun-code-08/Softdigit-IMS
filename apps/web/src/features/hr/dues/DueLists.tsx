import { useMakeDueList, type Due, type ListAsked } from '@/hooks/use-dues';
import { showActionError } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { checkExportAllowed } from '@/lib/export-gate';
import { Button } from '../ui/basics';
import { saveFile } from '../ui/save-file';
import { listFileName, listsOf, type DueList } from './due-text';

const FORMATS = [['xlsx', 'Excel'], ['csv', 'CSV']] as const;

/** The people behind a tax or the welfare fund, as a file to type from at the office or the portal. */
export function DueLists({ due }: { due: Due }) {
  const make = useMakeDueList(due.id);
  async function save(list: DueList, format: ListAsked['format']) {
    if (!checkExportAllowed()) return;
    try {
      saveFile(await make.mutateAsync({ format, ...(list.placeId && { placeId: list.placeId }) }), listFileName(due, list, format));
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'The list was not made. Try again.') });
    }
  }
  return (
    <section>
      <h3 className="hr-headline mb-3">Lists to type from</h3>
      <ul className="rounded-hr-control border border-hr-line">
        {listsOf(due).map((list) => (
          <li key={list.placeId ?? ''} className="flex flex-wrap items-center gap-3 border-t border-hr-pressed px-4 py-3 first:border-t-0">
            <p className="hr-body-medium min-w-0 flex-1 break-words">{list.name}</p>
            {FORMATS.map(([format, name]) => <Button key={format} look="secondary" size="small" icon="download" disabled={make.isPending} aria-label={`${list.name}: ${name}`} onClick={() => void save(list, format)}>{name}</Button>)}
          </li>
        ))}
      </ul>
      <p className="hr-foot mt-2 text-hr-muted">They are no official forms. Each time is written into the change history.</p>
    </section>
  );
}
