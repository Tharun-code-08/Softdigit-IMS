import { useState, type ReactElement, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { HrList } from '@/components/hr/HrList';
import { HrListTools } from '@/components/hr/HrListTools';
import { HrButtons, HrLocked } from '@/components/hr/HrParts';
import { HrPayFileSheet } from '@/components/hr/HrPayFileSheet';
import { HrPayReportFilterSheet, type PayReportChoice } from '@/components/hr/HrPayReportFilterSheet';
import { Button } from '@/components/ui';
import { usePayRights } from '@/hooks/use-hr-payroll';
import { useHrShopText } from '@/hooks/use-hr-setup';
import { useWholeList } from '@/hooks/use-whole-list';
import { DUE_WORDS } from '@/lib/hr/due-text';
import { holdsHiddenText, leftOutText, ownersFileText, PAY_REPORT_WORDS, PAY_REPORTS, payPeriodText, payReportFile, searchedText } from '@/lib/hr/pay-report-text';
import type { PayReportAnswer, PayReportAsked } from '@/lib/hr/pay-report-types';
import type { PayReport } from '@/lib/hr/pay-types';
import { nobodyFoundText, REPORT_WORDS } from '@/lib/hr/report-text';
import { sortRows, type Sort, type SortColumn } from '@/lib/hr/sort-rows';
import { spacing } from '@/theme';

/** What the page asks for, and how it asks for something else. */
export type PayReportPage = {
  asked: PayReportAsked;
  /** Why the server would refuse the months, or null. */
  problem: string | null;
  search: string;
  sort: Sort;
  onSearch: (typed: string) => void;
  onShow: (choice: PayReportChoice) => void;
};

/** What is used of the query. Without months that the server would take it does not run. */
type Reading<Report> = { data: PayReportAnswer<Report> | undefined; isError: boolean; isRefetchError: boolean; error: unknown; refetch: () => Promise<unknown> };
type Props<Report, Row> = {
  report: PayReport;
  page: PayReportPage;
  query: Reading<Report>;
  rowsOf: (report: Report) => readonly Row[];
  /** Left out: this report has no search. */
  isFound?: (row: Row, search: string) => boolean;
  /** What the rows can be sorted by, the order of the server first. */
  columns: readonly SortColumn<Row>[];
  rowId: (row: Row) => string;
  renderItem: (row: Row, report: Report) => ReactElement;
  /** What all of it comes to. */
  totals: (report: Report) => ReactNode;
  /** What the report counts. */
  hint: (report: Report) => string;
};

/** What both reports about pay have: their months, one shop or all, an order, and a file of what is on the page. */
export function HrPayReportList<Report, Row>({ report, page, query, rowsOf, isFound, columns, rowId, renderItem, totals, hint }: Props<Report, Row>) {
  const { asked, problem, search, sort, onSearch, onShow } = page;
  const { isOwner } = usePayRights();
  const answer = query.data;
  const rows: readonly Row[] = answer ? rowsOf(answer.report) : [];
  const searched = isFound ? search : '';
  const shown = sortRows(isFound ? rows.filter((row) => isFound(row, search)) : rows, columns, sort);
  const found = useWholeList(query, shown, rowId);
  // Months that the server would refuse are not asked for, so there is nothing to wait for.
  const list: typeof found = problem ? { ...found, view: 'empty', rows: [] } : found;
  const shopText = useHrShopText('employees', asked.shopId);
  const [open, setOpen] = useState<'FILTER' | 'FILE' | null>(null);
  const close = () => setOpen(null);
  const exportIt = () => setOpen('FILE');
  const leftOut = leftOutText(answer?.inOwnersRun ?? 0);
  const hidden = answer ? holdsHiddenText(answer) : null;
  const ownersFile = isOwner ? ownersFileText(answer ?? {}) : null;
  const { title } = PAY_REPORTS[report];
  const about = `${payPeriodText(asked)}, ${shopText}`;

  /** Without a row there is nothing above the list, and this would say that there is nobody at all. */
  const withLeftOut = (text: string) => [text, leftOut].filter(Boolean).join('\n\n');
  function empty() {
    if (problem) return { icon: 'calendar-outline' as const, title: 'Choose other months', message: problem };
    if (rows.length > 0) return { icon: 'search-outline' as const, title: REPORT_WORDS.nobodyFound.title, message: withLeftOut(nobodyFoundText(search)), actionLabel: REPORT_WORDS.nobodyFound.action, onAction: () => onSearch('') };
    const { nothing } = PAY_REPORT_WORDS;
    return { icon: 'document-text-outline' as const, title: nothing.title, message: withLeftOut(nothing.body) };
  }

  return (
    <>
      <HrList
        list={list}
        part={JSON.stringify([report, asked, searched, sort])}
        about="the report"
        renderItem={(row) => renderItem(row, answer!.report)}
        header={answer ? (
          <View style={styles.head}>
            {leftOut ? <HrLocked>{leftOut}</HrLocked> : null}
            {hidden ? <HrLocked>{hidden}</HrLocked> : null}
            {totals(answer.report)}
            <HrListTools hint={hint(answer.report)} exporting={false} onExport={exportIt} />
          </View>
        ) : undefined}
        search={isFound ? { value: search, placeholder: 'Search by name or number', onSearch } : undefined}
        shown={about}
        onFilter={() => setOpen('FILTER')}
        empty={empty()}
      >
        {/* The website makes a file of an empty report too. */}
        {list.view === 'empty' && answer && !problem ? <HrButtons><Button label="Export" icon="share-outline" variant="secondary" size="sm" fullWidth={false} accessibilityLabel="Export this report as a file" onPress={exportIt} /></HrButtons> : null}
      </HrList>
      {open === 'FILTER' ? <HrPayReportFilterSheet start={{ from: asked.from, to: asked.to, shop: asked.shopId ?? '', sort }} columns={columns} onShow={onShow} onClose={close} /> : null}
      {open === 'FILE' ? (
        <HrPayFileSheet
          title={`Save “${title}” as a file`}
          about={about}
          follows={[...(searched ? [searchedText(searched)] : []), ...(leftOut ? [leftOut] : []), ...(ownersFile ? [ownersFile] : []), DUE_WORDS.writtenDown]}
          asked={(format) => payReportFile(report, asked, searched, format)}
          failed={PAY_REPORT_WORDS.exportFailed}
          onClose={close}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  head: { gap: spacing.md },
});
