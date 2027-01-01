import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { Stack, useIsFocused } from 'expo-router';
import { FilterChips } from '@/components/FilterChips';
import { HrAttendanceOnly } from '@/components/hr/HrAttendanceOnly';
import { HrReportList, type Nobody, type ReportPage } from '@/components/hr/HrReportList';
import { HrJoinerRow, HrLateOrAbsentRow, HrPersonRow } from '@/components/hr/HrReportRows';
import { EmptyState, Screen } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrAddress } from '@/hooks/use-hr-address';
import { useHrAttendanceOn } from '@/hooks/use-hr-approvals';
import { usePayRights, usePaySetup } from '@/hooks/use-hr-payroll';
import { useHrDaysReport, useHrJoinersLeavers, useHrPeopleReport } from '@/hooks/use-hr-reports';
import { useHrSettingKeys } from '@/hooks/use-hr-setup';
import { ID } from '@/lib/hr/address';
import { companyToday, isRealDay } from '@/lib/hr/clock';
import { payReportPath } from '@/lib/hr/hr-pages';
import { openHrAddress } from '@/lib/hr/open-page';
import { PAY_REPORT_NAMES, PAY_REPORTS } from '@/lib/hr/pay-report-text';
import {
  dayMissingText, daysColumns, isAboutAttendance, JOINERS_COLUMNS, notStartedText, peopleColumns, periodIn, periodProblem, REPORT_NAMES, REPORT_WORDS, REPORTS, type DaysReport, type ReportName,
} from '@/lib/hr/report-text';
import type { DayLine, JoinerLeaverLine, PersonLine, ReportAbout } from '@/lib/hr/report-types';
import type { Sort } from '@/lib/hr/sort-rows';

/** Who was here, who came late and who was absent in a period, and who joined and left. Which report, the period, the shop, the search and one person of those it finds stand in the address. */
export default function HrReportsScreen() {
  const { answersApprovals } = useHrRights();
  return <Screen style={styles.screen}>{answersApprovals ? <Reports /> : <EmptyState icon="lock-closed-outline" {...REPORT_WORDS.notForYou} />}</Screen>;
}

const ADDRESS = { report: REPORT_NAMES, from: isRealDay, to: isRealDay, shop: ID, search: 'search', person: ID } as const;
const AS_SENT: Sort = { by: '', isTurned: false };

function Reports() {
  const today = companyToday();
  // Attendance and the job histories are switched on apart from each other.
  const attendance = useHrAttendanceOn();
  const settings = useHrSettingKeys();
  const hasJobs = (settings.data?.length ?? 0) > 0;
  const { asked: address, change } = useHrAddress(ADDRESS);
  const { search = '', shop: shopId, person: employeeId } = address;
  const report = address.report ?? (attendance.data === false ? 'joiners-and-leavers' : 'attendance');
  const period = periodIn(address, today);
  /** The order belongs to one report: another one has other columns. */
  const [order, setOrder] = useState<{ of: ReportName; sort: Sort }>({ of: report, sort: AS_SENT });

  const { sees } = usePayRights();
  const hasPayReports = !!usePaySetup('', sees).data && sees;
  /** Those about pay have a page of their own, with months of their own, so they do not take the period with them. */
  function show(next: string) {
    const aboutPay = PAY_REPORT_NAMES.find((name) => name === next);
    if (aboutPay) openHrAddress(payReportPath(aboutPay));
    else change({ report: next });
  }

  const has = (name: ReportName) => name === report || (isAboutAttendance(name) ? attendance.data === true : hasJobs);
  const page: ReportPage = {
    asked: { ...period, shopId },
    problem: periodProblem(period),
    search,
    employeeId,
    sort: order.of === report ? order.sort : AS_SENT,
    onSearch: (typed) => change({ search: typed, person: '' }),
    // Both days, so that the page still means the same tomorrow.
    onShow: ({ from, to, shop, sort }) => {
      setOrder({ of: report, sort });
      change({ from, to, shop });
    },
  };

  return (
    <>
      <Stack.Screen options={{ title: REPORTS[report].title }} />
      <FilterChips
        value={report}
        onChange={show}
        options={[...REPORT_NAMES.filter(has).map((name) => ({ value: name, label: REPORTS[name].tab })), ...(hasPayReports ? PAY_REPORT_NAMES.map((name) => ({ value: name, label: PAY_REPORTS[name].title })) : [])]}
        keepsChosenInView
      />
      {report === 'joiners-and-leavers' ? <JoinersReport page={page} /> : (
        <HrAttendanceOnly>{report === 'attendance' ? <PeopleReport page={page} /> : <LateOrAbsentReport key={report} report={report} page={page} />}</HrAttendanceOnly>
      )}
    </>
  );
}

type PageProps = { page: ReportPage };
const personId = ({ employeeId }: PersonLine) => employeeId;
const dayId = ({ employeeId, day }: DayLine) => `${employeeId}:${day.date}`;
const stepId = ({ employeeId, step }: JoinerLeaverLine) => `${employeeId}:${step}`;

/** Why nobody is in a report about attendance, when that is no good news. */
const nobodyIn = ({ notStarted }: ReportAbout): Nobody =>
  notStarted > 0 ? { icon: 'time-outline', ...REPORT_WORDS.notStarted } : { icon: 'people-outline', ...REPORT_WORDS.nobodyHere };
const withNotStarted = (text: string) => (about: ReportAbout) => [text, notStartedText(about)].filter(Boolean).join(' ');

function PeopleReport({ page }: PageProps) {
  const query = useHrPeopleReport(page.asked, useIsFocused() && !page.problem);
  return (
    <HrReportList
      report="attendance"
      page={page}
      query={query}
      columnsOf={peopleColumns}
      rowId={personId}
      renderItem={(line, shown) => <HrPersonRow line={line} lines={shown} sortedBy={page.sort.by} asked={page.asked} />}
      notes={withNotStarted(REPORT_WORDS.aboutPeople)}
      nobody={nobodyIn}
    />
  );
}

const ABOUT_DAYS = {
  late: { text: REPORT_WORDS.aboutLate, good: REPORT_WORDS.nobodyLate },
  absent: { text: REPORT_WORDS.aboutAbsent, good: REPORT_WORDS.nobodyAbsent },
} as const;
function LateOrAbsentReport({ report, page }: PageProps & { report: DaysReport }) {
  const query = useHrDaysReport(report, page.asked, useIsFocused() && !page.problem);
  const { text, good } = ABOUT_DAYS[report];
  return (
    <HrReportList
      report={report}
      page={page}
      query={query}
      columnsOf={() => daysColumns(report)}
      rowId={dayId}
      renderItem={(line) => <HrLateOrAbsentRow line={line} />}
      notes={withNotStarted(text)}
      nobody={(about) => (about.people > 0 ? { icon: 'checkmark-circle-outline', ...good } : nobodyIn(about))}
    />
  );
}

function JoinersReport({ page }: PageProps) {
  const query = useHrJoinersLeavers(page.asked, useIsFocused() && !page.problem);
  if (query.data === null) return <EmptyState icon="people-outline" {...REPORT_WORDS.notSwitchedOn} />;
  return (
    <HrReportList
      report="joiners-and-leavers"
      page={page}
      query={query}
      columnsOf={() => JOINERS_COLUMNS}
      rowId={stepId}
      renderItem={(line) => <HrJoinerRow line={line} />}
      notes={(about) => [REPORT_WORDS.aboutJobs, dayMissingText(about)].filter(Boolean).join(' ')}
      nobody={() => ({ icon: 'people-outline', ...REPORT_WORDS.nobodyMoved })}
    />
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
});
