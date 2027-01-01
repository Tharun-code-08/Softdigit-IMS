import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Stack, useIsFocused } from 'expo-router';
import { FilterChips } from '@/components/FilterChips';
import { HrAmountLine, HrTotals } from '@/components/hr/HrAmounts';
import { HrNewPayroll } from '@/components/hr/HrPayrollGate';
import { HrPayReportList, type PayReportPage } from '@/components/hr/HrPayReportList';
import { HrCostRow, HrRegisterRow } from '@/components/hr/HrPayReportRows';
import { Card, Screen } from '@/components/ui';
import { useHrAddress } from '@/hooks/use-hr-address';
import { useHrCostByShop, useHrSalaryRegister } from '@/hooks/use-hr-pay-reports';
import { ID, MONTH } from '@/lib/hr/address';
import { companyToday } from '@/lib/hr/clock';
import { COST_COLUMNS, costId, olderPayrollText, PAY_REPORT_NAMES, PAY_REPORT_WORDS, PAY_REPORTS, payPeriodIn, payPeriodProblem, registerColumns } from '@/lib/hr/pay-report-text';
import type { Costs, Register, RegisterRow } from '@/lib/hr/pay-report-types';
import type { PayReport } from '@/lib/hr/pay-types';
import { rupees } from '@/lib/hr/payroll-format';
import { isSearched } from '@/lib/hr/report-text';
import type { Sort } from '@/lib/hr/sort-rows';

/** The salary register and the cost by shop. Which one, the months, the shop and the search stand in the address. */
export default function HrPayReportScreen() {
  return (
    <Screen style={styles.screen}>
      <HrNewPayroll page="reports">{() => <PayReports />}</HrNewPayroll>
    </Screen>
  );
}

const ADDRESS = { report: PAY_REPORT_NAMES, from: MONTH, to: MONTH, shop: ID, search: 'search' } as const;
const AS_SENT: Sort = { by: '', isTurned: false };

function PayReports() {
  const { asked: address, change } = useHrAddress(ADDRESS);
  const { search = '', shop: shopId } = address;
  const report: PayReport = address.report ?? 'salary-register';
  const period = payPeriodIn(address, companyToday());
  /** The order belongs to one report: the other one has other columns. */
  const [order, setOrder] = useState<{ of: PayReport; sort: Sort }>({ of: report, sort: AS_SENT });
  const page: PayReportPage = {
    asked: { ...period, shopId },
    problem: payPeriodProblem(period),
    search,
    sort: order.of === report ? order.sort : AS_SENT,
    onSearch: (typed) => change({ search: typed }),
    // Both months, so that the page still means the same next month.
    onShow: ({ from, to, shop, sort }) => {
      setOrder({ of: report, sort });
      change({ from, to, shop });
    },
  };
  return (
    <>
      <Stack.Screen options={{ title: PAY_REPORTS[report].title }} />
      <FilterChips value={report} onChange={(next) => change({ report: next })} options={PAY_REPORT_NAMES.map((name) => ({ value: name, label: PAY_REPORTS[name].title }))} />
      {report === 'salary-register' ? <SalaryRegister page={page} /> : <CostByShop page={page} />}
    </>
  );
}

const payslipId = ({ id }: RegisterRow) => id;

function SalaryRegister({ page }: { page: PayReportPage }) {
  const query = useHrSalaryRegister(page.asked, useIsFocused() && !page.problem);
  const isRange = page.asked.from !== page.asked.to;
  return (
    <HrPayReportList
      report="salary-register"
      page={page}
      query={query}
      rowsOf={({ rows }: Register) => rows}
      isFound={isSearched}
      columns={registerColumns(isRange)}
      rowId={payslipId}
      renderItem={(row, { columns }) => <HrRegisterRow row={row} columns={columns} isRange={isRange} />}
      totals={({ totals }) => <HrTotals totals={(['gross', 'deductions', 'net'] as const).map((name) => ({ ...PAY_REPORT_WORDS.totals[name], value: rupees(totals[name]) }))} />}
      hint={() => PAY_REPORTS['salary-register'].subtitle}
    />
  );
}

function CostByShop({ page }: { page: PayReportPage }) {
  const query = useHrCostByShop(page.asked, useIsFocused() && !page.problem);
  const { adminCharge: admin, cost, homeShop } = PAY_REPORT_WORDS;
  return (
    <HrPayReportList
      report="cost-by-shop"
      page={page}
      query={query}
      rowsOf={({ rows }: Costs) => rows}
      columns={COST_COLUMNS}
      rowId={costId}
      renderItem={(row, { rows }) => <HrCostRow row={row} rows={rows} />}
      totals={({ adminCharge, total }) => (
        <Card style={styles.card}>
          <View>
            {adminCharge !== null ? <HrAmountLine label={admin.label} amount={rupees(adminCharge)} note={admin.caption} /> : null}
            <HrAmountLine label={cost.label} amount={rupees(total)} note={cost.caption} isTotal={adminCharge !== null} />
          </View>
        </Card>
      )}
      hint={({ withoutCompanyPart }) => [homeShop, olderPayrollText(withoutCompanyPart)].filter(Boolean).join(' ')}
    />
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  card: { marginBottom: 0 },
});
