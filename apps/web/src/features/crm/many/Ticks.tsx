import { TableCell, TableHead } from '@/components/ui/table';
import type { Selection } from './selection';

/** The tick box of the heading: all rows of this page. */
export function TickAll({ ids, selection, what }: { ids: string[]; selection: Selection; what: string }) {
  const many = ids.filter((id) => selection.chosen.has(id)).length;
  const all = ids.length > 0 && many === ids.length;
  return (
    <TableHead className="w-8">
      <input type="checkbox" className="h-4 w-4" aria-label={`Choose all ${what} of this page`} checked={all} ref={(box) => { if (box) box.indeterminate = many > 0 && !all; }} onChange={() => selection.set(ids, !all)} />
    </TableHead>
  );
}

export function Tick({ id, name, selection }: { id: string; name: string; selection: Selection }) {
  return (
    <TableCell className="w-8" onClick={(event) => event.stopPropagation()}>
      <input type="checkbox" className="h-4 w-4" aria-label={`Choose ${name}`} checked={selection.chosen.has(id)} onChange={() => selection.set([id], !selection.chosen.has(id))} />
    </TableCell>
  );
}
