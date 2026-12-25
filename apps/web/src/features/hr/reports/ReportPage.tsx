import type { Report } from '@/hooks/use-attendance-reports';
import { useEmployeeShops } from '@/hooks/use-employees';
import { useHrShops } from '@/hooks/use-hr-setup';
import { DaysReport } from './DaysReport';
import { JoinersLeaversReport } from './JoinersLeaversReport';
import { PeopleReport } from './PeopleReport';
import { ReportFrame } from './ReportFrame';

/** The attendance, late and absent reports. */
export function ReportPage({ report }: { report: Report }) {
  return (
    <ReportFrame report={report} shops={useHrShops()}>
      {(list, daysOf) => (report === 'attendance' ? <PeopleReport {...list} daysOf={daysOf} /> : <DaysReport key={report} report={report} {...list} />)}
    </ReportFrame>
  );
}

/** The shops come from the staff form: those of attendance are closed without it. */
export function JoinersLeaversPage() {
  const shops = useEmployeeShops();
  const named = shops.data?.map(({ id, shopName }) => ({ id, name: shopName }));
  return <ReportFrame report="joiners-and-leavers" shops={{ ...shops, data: named }}>{(list) => <JoinersLeaversReport {...list} />}</ReportFrame>;
}
