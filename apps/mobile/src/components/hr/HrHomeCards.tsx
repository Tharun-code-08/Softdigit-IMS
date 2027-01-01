import { StyleSheet, Text, View } from 'react-native';
import { HrFold } from '@/components/hr/HrFold';
import { HrNeedsYou, HrOwnerFolds } from '@/components/hr/HrHomeOwner';
import { HrHomeToday } from '@/components/hr/HrHomeToday';
import { HrNameRow, HrRow, HrRows } from '@/components/hr/HrLinks';
import { HrNotUpToDate, HrSection, HrText } from '@/components/hr/HrParts';
import { ListSkeleton } from '@/components/ListSkeleton';
import { StaleNotice } from '@/components/StaleNotice';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrApprovalCounts } from '@/hooks/use-hr-approvals';
import { useHrToday, type useHrHome } from '@/hooks/use-hr-home';
import { getApiErrorMessage } from '@/lib/api-error';
import { timeOn } from '@/lib/hr/clock';
import { formatLongDay } from '@/lib/hr/dates';
import { SUMMARY, toDoRows } from '@/lib/hr/home-rows';
import { debtText, greeting, missingText, namesText } from '@/lib/hr/home-text';
import type { HrHome } from '@/lib/hr/home-types';
import { employeePath } from '@/lib/hr/hr-links';
import { lastPayText, leaverRunPath, runPath, titleOfRun } from '@/lib/hr/payroll-format';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing, typography } from '@/theme';

/** Without attendance nothing can wait in Approvals. */
const NONE = { total: 0, forOwner: 0 };

/** HR home: what waits for an answer, how today goes, and the rest folded. The website's features/hr/home. */
export function HrHomeCards({ home, query, isInFront }: { home: HrHome; query: ReturnType<typeof useHrHome>; /** Nothing is asked behind another page. */ isInFront: boolean }) {
  const { attendance, owner, setup } = home;
  const name = useAuthStore((s) => s.user?.name ?? '');
  const today = useHrToday(isInFront && attendance);
  const approvals = useHrApprovalCounts({ enabled: isInFront && attendance });
  return (
    <View style={styles.cards}>
      <View>
        <Text style={styles.greeting} accessibilityRole="header">{greeting(name, timeOn(home.date, home.at))}</Text>
        <Text style={styles.day}>{formatLongDay(home.date)}</Text>
      </View>
      <HrNotUpToDate query={query.isRefetchError || !attendance ? query : today} />
      {owner ? <HrNeedsYou owner={owner} approvals={attendance ? approvals.data : NONE} isInFront={isInFront} /> : null}
      {attendance ? <ToDo approvals={approvals} isOwner={owner !== null} /> : null}
      {attendance ? <Today today={today} /> : null}
      {setup ? (
        <HrSection title={missingText(setup.missing)} warning>
          <HrRow title="Open the list" to="/hr/setup?show=Still+open" />
        </HrSection>
      ) : null}
      {owner ? <HrOwnerFolds owner={owner} /> : null}
      <Folds home={home} />
    </View>
  );
}

/** What waits for HR. Its numbers are those of Approvals. */
function ToDo({ approvals: { data, isError, error, refetch }, isOwner }: { approvals: ReturnType<typeof useHrApprovalCounts>; isOwner: boolean }) {
  return (
    <HrSection title="To do">
      {!data && isError ? <StaleNotice message={`Could not load what is to do. ${getApiErrorMessage(error, '')}`.trim()} onRetry={() => void refetch()} /> : null}
      {!data && !isError ? <HrText tone="muted">Loading what is to do</HrText> : null}
      {data?.total === 0 ? <HrText tone="muted">Nothing about attendance waits for HR.</HrText> : null}
      {data ? <HrRows rows={toDoRows(data, isOwner)} /> : null}
      <HrRow title="Approvals" to="/hr/approvals" />
    </HrSection>
  );
}

function Today({ today: { data, isError, error, refetch } }: { today: ReturnType<typeof useHrToday> }) {
  if (data) return <HrHomeToday today={data} />;
  // Home was switched off meanwhile, and the next reading of this page says so.
  if (data === null) return null;
  return isError ? <StaleNotice message={`Could not load the numbers of today. ${getApiErrorMessage(error, '')}`.trim()} onRetry={() => void refetch()} /> : <ListSkeleton />;
}

const answersPath = (show: string) => `/hr/settings/privacy-notice?view=Who+has+read+it&show=${show}`;
const toBank = (id: string) => employeePath(id, 'bank');

/** What HR and the Owner look at now and then. Each is a card, and one that is null is not there. */
function Folds({ home: { people, phoneApp, documents, notice, notReady, lastPays, openDebts, payslipsLeft } }: { home: HrHome }) {
  const { isOwnRecord } = useHrRights();
  const duePays = (lastPays ?? []).filter(({ payOpen }) => payOpen);
  const ending = documents ? documents.over + documents.soon : 0;
  const missing = notReady ? notReady.withoutAccount.count + notReady.withoutPay.count : 0;
  return (
    <>
      {people ? (
        <HrFold title="People" summary={SUMMARY.people(people.working)}>
          <HrRow title="Work here today" count={people.working} />
          <HrRow title="On notice" count={people.onNotice} to="/hr/employees?status=ON_NOTICE" />
          <HrRow title="Joined in the last 30 days" count={people.joined} />
          <HrRow title="Last day within the next 30 days" count={people.leaving} />
          <HrRow title="Employees" to="/hr/employees" />
          <HrRow title="Add employee" to="/hr/employees/new" />
        </HrFold>
      ) : null}
      {phoneApp ? (
        <HrFold title="Phone app" summary={SUMMARY.phoneApp(phoneApp.joined)}>
          <HrRow title="Have joined" count={phoneApp.joined} />
          <HrRow title="Invited" count={phoneApp.invited} />
          {phoneApp.expired > 0 ? <HrRow title="Invited, but the invitation is over" count={phoneApp.expired} /> : null}
          <HrRow title="Not invited" count={phoneApp.notInvited} />
          <HrRow title="Blocked" count={phoneApp.blocked} />
          {phoneApp.phonesWaiting !== null ? <HrRow title="New phones that wait" count={phoneApp.phonesWaiting} /> : null}
          <HrRow title="App access" to="/hr/employees" />
        </HrFold>
      ) : null}
      {documents ? (
        <HrFold title="Documents" summary={SUMMARY.documents(ending)}>
          {ending === 0 ? <HrText>No document ends within the next 30 days.</HrText> : (
            <>
              <HrRow title="Are over" count={documents.over} />
              <HrRow title="End within the next 30 days" count={documents.soon} />
              <HrNameRow title="Whose documents" list={documents.people} to={(id) => employeePath(id, 'documents')} />
            </>
          )}
        </HrFold>
      ) : null}
      {notice ? (
        <HrFold title="Privacy notice" summary={SUMMARY.notice(notice.unread + (notice.notAgreed?.count ?? 0) + notice.accountAfterNo.count)}>
          <HrRow title="Have not read it yet" count={notice.unread} to={answersPath('NOT_YET')} />
          {notice.notAgreed ? <HrNameRow title="Do not agree" list={notice.notAgreed} to={(id) => employeePath(id, 'login')} all={{ label: 'Answers', to: answersPath('NOT_AGREED') }} /> : null}
          <HrNameRow title="Said no to a bank account, and one is still here" list={notice.accountAfterNo} to={(id) => employeePath(id, 'login')} all={{ label: 'Answers', to: answersPath('BANK_NO') }} />
          <HrRow title="Who has read it" to={answersPath('ALL')} />
        </HrFold>
      ) : null}
      {duePays.length > 0 ? (
        <HrFold title="Last pay due" summary={SUMMARY.lastPays(duePays.length)}>
          {/* Only the Owner starts a run for whoever reads this. */}
          {duePays.map((pay) => (isOwnRecord(pay.id) ? <HrRow key={pay.id} title={pay.name} text={`${lastPayText(pay)} Only the Owner can start this run.`} /> : <HrRow key={pay.id} title={pay.name} text={lastPayText(pay)} to={leaverRunPath(pay.id)} />))}
        </HrFold>
      ) : null}
      {openDebts && openDebts.count > 0 ? (
        <HrFold title="Owed, and not taken by a run" summary={SUMMARY.debts(openDebts.count)}>
          {openDebts.debts.map((debt) => <HrRow key={debt.id} title={debt.employee.name} text={debtText(debt)} to={`/hr/advances?open=${debt.id}`} />)}
          {openDebts.count > openDebts.debts.length ? <HrRow title="More of them" count={openDebts.count - openDebts.debts.length} to="/hr/advances" /> : <HrRow title="Advances" to="/hr/advances" />}
        </HrFold>
      ) : null}
      {payslipsLeft && payslipsLeft.length > 0 ? (
        <HrFold title="Payslips to give out" summary={SUMMARY.payslips(payslipsLeft.length)}>
          {/* The person of a leaver run is the one who waits. */}
          {payslipsLeft.map((run) => <HrRow key={run.id} title={titleOfRun({ ...run, people: run.left.people })} text={`Paid, and no payslip yet: ${namesText(run.left)}`} to={`${runPath(run)}?part=Payslips`} />)}
        </HrFold>
      ) : null}
      {notReady ? (
        <HrFold title="Not ready for payroll" summary={SUMMARY.notReady(missing)}>
          {missing === 0 ? <HrText>Everybody has a salary, and a bank account or a UPI ID.</HrText> : null}
          <HrNameRow title="Without a bank account or UPI ID" list={notReady.withoutAccount} to={toBank} />
          <HrNameRow title="Without a salary today" list={notReady.withoutPay} to={(id) => `/hr/payroll/structures?employee=${encodeURIComponent(id)}`} />
        </HrFold>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  cards: { gap: spacing.md, marginBottom: spacing.lg },
  greeting: { fontSize: typography.size.xl, fontWeight: '700', color: colors.text },
  day: { fontSize: typography.size.base, color: colors.textSecondary, marginTop: 2 },
});
