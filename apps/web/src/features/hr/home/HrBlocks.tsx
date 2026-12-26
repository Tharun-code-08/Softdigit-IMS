import type { HrHome } from '@/hooks/use-hr-home';
import { Card, CardTitle, TextLink } from '../ui/basics';
import { useOwnRecord } from '../door/use-hr-can';
import { lastPayText, leaverRunPath, periodOf, runPath, titleOfRun } from '../payroll/payroll-format';
import { Calm, CountRow, employeePath, LINE, LinkRow, NameRow } from './home-parts';
import { debtText, namesText } from './home-text';
import { ToDo, type Counted } from './ToDo';

const answersPath = (show: string) => `/hr/settings/privacy-notice?view=Who+has+read+it&show=${show}`;
const toBank = (id: string) => employeePath(id, 'bank');

/** What HR and the Owner see. Each is a card in the columns of the page; one that is null is not there. */
export function HrBlocks({ home: { attendance, owner, people, phoneApp, documents, notice, notReady, lastPays, openDebts, payslipsLeft }, approvals }: { home: HrHome; approvals: Counted }) {
  const isOwn = useOwnRecord();
  const duePays = (lastPays ?? []).filter(({ payOpen }) => payOpen);
  return (
    <>
      {attendance && <ToDo approvals={approvals} isOwner={owner !== null} />}
      {people && (
        <Card aria-label="People">
          <CardTitle action={<TextLink to="/hr/employees">Employees</TextLink>}>People</CardTitle>
          <ul>
            <CountRow label="Work here today" count={people.working} />
            <CountRow label="On notice" count={people.onNotice} to="/hr/employees?status=ON_NOTICE" />
            <CountRow label="Joined in the last 30 days" count={people.joined} />
            <CountRow label="Last day within the next 30 days" count={people.leaving} />
          </ul>
        </Card>
      )}
      {phoneApp && (
        <Card aria-label="Phone app">
          <CardTitle action={<TextLink to="/hr/employees" aria-label="Employees, with their app access">App access</TextLink>}>Phone app</CardTitle>
          <ul>
            <CountRow label="Have joined" count={phoneApp.joined} />
            <CountRow label="Invited" count={phoneApp.invited} />
            {phoneApp.expired > 0 && <CountRow label="Invited, but the invitation is over" count={phoneApp.expired} />}
            <CountRow label="Not invited" count={phoneApp.notInvited} />
            <CountRow label="Blocked" count={phoneApp.blocked} />
            {phoneApp.phonesWaiting !== null && <CountRow label="New phones that wait" count={phoneApp.phonesWaiting} />}
          </ul>
        </Card>
      )}
      {documents && (
        <Card aria-label="Documents">
          <CardTitle>Documents</CardTitle>
          {documents.people.count === 0 ? <Calm>No document ends within the next 30 days.</Calm> : (
            <ul>
              <CountRow label="Are over" count={documents.over} />
              <CountRow label="End within the next 30 days" count={documents.soon} />
              <NameRow title="Whose documents" list={documents.people} to={(id) => employeePath(id, 'documents')} />
            </ul>
          )}
        </Card>
      )}
      {notice && (
        <Card aria-label="Privacy notice">
          <CardTitle action={<TextLink to={answersPath('ALL')}>Who has read it</TextLink>}>Privacy notice</CardTitle>
          <ul>
            <CountRow label="Have not read it yet" count={notice.unread} to={answersPath('NOT_YET')} />
            {notice.notAgreed && <NameRow title="Do not agree" list={notice.notAgreed} to={(id) => employeePath(id, 'login')} all={{ to: answersPath('NOT_AGREED'), label: 'Answers' }} />}
            <NameRow title="Said no to a bank account, and one is still here" list={notice.accountAfterNo} to={(id) => employeePath(id, 'login')} all={{ to: answersPath('BANK_NO'), label: 'Answers' }} />
          </ul>
        </Card>
      )}
      {duePays.length > 0 && (
        <Card aria-label="Last pay due">
          <CardTitle>Last pay due</CardTitle>
          <ul>{duePays.map((pay) => (isOwn(pay)
            // Only the Owner starts a run for whoever reads this.
            ? <li key={pay.id} className={`${LINE} px-4 py-3`}><p className="hr-body-medium">{pay.name}</p><p className="hr-foot text-hr-muted">{lastPayText(pay)} Only the Owner can start this run.</p></li>
            : <LinkRow key={pay.id} to={leaverRunPath(pay.id)} title={pay.name} text={lastPayText(pay)} />))}</ul>
        </Card>
      )}
      {!!openDebts?.count && (
        <Card aria-label="Owed, and not taken by a run">
          <CardTitle action={<TextLink to="/hr/advances">Advances</TextLink>}>Owed, and not taken by a run</CardTitle>
          <ul>
            {openDebts.debts.map((debt) => <LinkRow key={debt.id} to={`/hr/advances?open=${debt.id}`} title={debt.employee.name} text={debtText(debt)} />)}
            {openDebts.count > openDebts.debts.length && <CountRow label="More of them" count={openDebts.count - openDebts.debts.length} to="/hr/advances" />}
          </ul>
        </Card>
      )}
      {!!payslipsLeft?.length && (
        <Card aria-label="Payslips to give out">
          <CardTitle>Payslips to give out</CardTitle>
          <ul>{payslipsLeft.map(({ id, month, type, ownerOnly, left }) => {
            const run = { ...periodOf(month), id, type, ownerOnly };
            // The person of a leaver run is the one who waits.
            return <LinkRow key={id} to={`${runPath(run)}?part=Payslips`} title={titleOfRun({ ...run, people: left.people })} text={`Paid, and no payslip yet: ${namesText(left)}`} />;
          })}</ul>
        </Card>
      )}
      {notReady && (
        <Card aria-label="Not ready for payroll">
          <CardTitle>Not ready for payroll</CardTitle>
          {notReady.withoutAccount.count + notReady.withoutPay.count === 0 && <Calm>Everybody has a salary, and a bank account or a UPI ID.</Calm>}
          <ul>
            <NameRow title="Without a bank account or UPI ID" list={notReady.withoutAccount} to={toBank} />
            <NameRow title="Without a salary today" list={notReady.withoutPay} to={(id) => `/hr/payroll/structures?employee=${id}`} />
          </ul>
        </Card>
      )}
    </>
  );
}
