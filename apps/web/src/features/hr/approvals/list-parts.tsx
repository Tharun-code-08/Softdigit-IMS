import { cn } from '@/lib/cn';
import { useAttendanceExport, type AttendanceExport } from '../attendance/use-export';
import { Button, LoadProblem } from '../ui/basics';

/** What both lists of the page have. */

export function TextLines({ lines, strong }: { lines: string[]; /** The first line is the heading of the others. */ strong?: boolean }) {
  return <>{lines.filter(Boolean).map((text, index) => <span key={index} className={cn('block wrap-anywhere', strong ? index === 0 ? 'font-semibold' : 'text-hr-muted' : 'line-clamp-2')}>{text}</span>)}</>;
}

export function ExportButton<T extends { employeeId: string; date: string | null }>({ file }: { file: AttendanceExport<T> }) {
  const { exporting, save } = useAttendanceExport();
  return <Button look="secondary" size="small" icon="download" busy={exporting && 'Exporting'} onClick={() => void save(file)}>Export</Button>;
}

type Pages = { error: unknown; isFetchNextPageError: boolean; hasNextPage: boolean; isFetching: boolean; fetchNextPage: () => unknown };

export function ListFoot({ list, text }: { list: Pages; text: string }) {
  if (list.isFetchNextPageError) return <LoadProblem what="next page of the list" error={list.error} onRetry={() => void list.fetchNextPage()} />;
  return (
    <div className="flex items-center gap-3">
      <span className="hr-foot text-hr-muted">{text}{list.hasNextPage ? ', more to load' : ''}</span>
      {/* The next page would stop the lines on screen from being read again, and then what was decided would stay there. */}
      {list.hasNextPage && <Button look="secondary" size="small" busy={list.isFetching && 'Loading'} onClick={() => void list.fetchNextPage()}>Load more</Button>}
    </div>
  );
}
