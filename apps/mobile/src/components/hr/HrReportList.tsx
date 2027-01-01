import { useState, type ReactElement } from 'react';
import { HrList } from '@/components/hr/HrList';
import { HrListTools } from '@/components/hr/HrListTools';
import { HrButtons } from '@/components/hr/HrParts';
import { HrReportFilterSheet, type ReportChoice } from '@/components/hr/HrReportFilterSheet';
import { SelectSheet } from '@/components/SelectSheet';
import { Button } from '@/components/ui';
import { useHrReportFile } from '@/hooks/use-hr-reports';
import { useHrShopText } from '@/hooks/use-hr-setup';
import { useWholeList } from '@/hooks/use-whole-list';
import type { Person } from '@/lib/hr/attendance-types';
import { FORMATS, isAboutAttendance, isSearched, NO_DAYS_OF_PERSON, nobodyFoundText, periodText, REPORTS, REPORT_WORDS, type ReportName } from '@/lib/hr/report-text';
import type { ReportAnswer, ReportAsked, ReportFormat } from '@/lib/hr/report-types';
import { sortRows, type Sort, type SortColumn } from '@/lib/hr/sort-rows';

/** What the page asks for, and how it asks for something else. */
export type ReportPage = {
  asked: ReportAsked;
  /** Why the server would refuse the period, or null. */
  problem: string | null;
  search: string;
  /** Of those that the search finds only this one. A new search takes it away. */
  employeeId?: string;
  sort: Sort;
  onSearch: (typed: string) => void;
  onShow: (choice: ReportChoice) => void;
};
export type Nobody = { icon: 'people-outline' | 'time-outline' | 'checkmark-circle-outline'; title: string; message: string };

/** What is used of the query. */
type Reading<Line, About> = { data: ReportAnswer<Line, About> | null | undefined; isError: boolean; isRefetchError: boolean; error: unknown; refetch: () => Promise<unknown> };

type Props<Line extends Person, About> = {
  report: ReportName;
  page: ReportPage;
  /** Without a period that the server would take it does not run. */
  query: Reading<Line, About>;
  /** What the lines can be sorted by, the order of the server first. */
  columnsOf: (lines: readonly Line[]) => readonly SortColumn<Line>[];
  rowId: (line: Line) => string;
  renderItem: (line: Line, shown: readonly Line[]) => ReactElement;
  /** What the report counts, and who is not in it. */
  notes: (about: About) => string;
  /** Why there is no line at all. */
  nobody: (about: About) => Nobody;
};

/** What every report has: a search, one period, one shop or all, an order, and a file of what is on the page. The website's reports/ReportFrame. */
export function HrReportList<Line extends Person, About extends object>({ report, page, query, columnsOf, rowId, renderItem, notes, nobody }: Props<Line, About>) {
  const { asked, problem, search, employeeId, sort, onSearch, onShow } = page;
  const lines: readonly Line[] = query.data?.lines ?? [];
  const about = query.data?.about;
  const columns = columnsOf(lines);
  const searched = lines.filter((line) => isSearched(line, search));
  const shown = sortRows(employeeId ? searched.filter((line) => line.employeeId === employeeId) : searched, columns, sort);
  // The server makes the file with everybody whom the search finds.
  const hasFile = shown.length === searched.length;
  const found = useWholeList(query, shown, rowId);
  // A period that the server would refuse is not asked for, so there is nothing to wait for.
  const list: typeof found = problem ? { ...found, view: 'empty', rows: [] } : found;
  const area = isAboutAttendance(report) ? 'attendance' : 'employees';
  const shopText = useHrShopText(area, asked.shopId);
  const { exporting, shareReport } = useHrReportFile();
  const [open, setOpen] = useState<'FILTER' | 'FORMAT' | null>(null);
  const close = () => setOpen(null);

  const chooseFormat = () => setOpen('FORMAT');
  function empty() {
    if (problem) return { icon: 'calendar-outline' as const, title: 'Choose another period', message: problem };
    if (lines.length > 0) return { icon: 'search-outline' as const, title: REPORT_WORDS.nobodyFound.title, message: searched.length > 0 ? NO_DAYS_OF_PERSON : nobodyFoundText(search), actionLabel: REPORT_WORDS.nobodyFound.action, onAction: () => onSearch('') };
    if (!about) return { icon: 'people-outline' as const, ...REPORT_WORDS.nobodyHere };
    const { message, ...rest } = nobody(about);
    return { ...rest, message: `${message}\n\n${notes(about)}` };
  }

  return (
    <>
      <HrList
        list={list}
        part={JSON.stringify([report, asked, search, employeeId, sort])}
        about="the report"
        renderItem={(line) => renderItem(line, shown)}
        header={about ? <HrListTools hint={notes(about)} exporting={exporting} onExport={hasFile ? chooseFormat : undefined} /> : undefined}
        search={{ value: search, placeholder: 'Search by name or number', onSearch }}
        shown={`${periodText(asked)}, ${shopText}`}
        onFilter={() => setOpen('FILTER')}
        empty={empty()}
      >
        {/* An empty report can be a good one, and somebody may want it on paper. */}
        {list.view === 'empty' && about && !problem && hasFile ? <HrButtons><Button label="Export" icon="share-outline" variant="secondary" size="sm" fullWidth={false} loading={exporting} accessibilityLabel="Export this report as a file" onPress={chooseFormat} /></HrButtons> : null}
      </HrList>
      {open === 'FILTER' ? <HrReportFilterSheet start={{ from: asked.from, to: asked.to, shop: asked.shopId ?? '', sort }} area={area} columns={columns} onShow={onShow} onClose={close} /> : null}
      <SelectSheet visible={open === 'FORMAT'} title={`Save “${REPORTS[report].title}” as`} value="" options={[...FORMATS]} onSelect={(format) => void shareReport(report, asked, search, format as ReportFormat)} onClose={close} />
    </>
  );
}
