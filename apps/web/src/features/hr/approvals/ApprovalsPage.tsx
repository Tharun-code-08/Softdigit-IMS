import { useNavigate, useSearchParams } from 'react-router-dom';
import { APPROVAL_KINDS, useApprovalCounts, useListAsCounted, type ApprovalKind } from '@/hooks/use-hr-approvals';
import { useClosesMonths } from '@/hooks/use-hr-months';
import { useHasPermission } from '@/hooks/use-hr-permission';
import { useHrShops } from '@/hooks/use-hr-setup';
import { useLeaveAvailable } from '@/hooks/use-leave';
import { dayIn } from '../attendance/clock';
import { DayDrawer } from '../attendance/DayDrawer';
import { ALL_SHOPS, ShopField, shopIdOf } from '../attendance/ShopField';
import { PermissionDrawer } from '../permission/PermissionDrawer';
import { LeaveDrawer } from '../leave/LeaveDrawer';
import { companyToday } from '../payroll/payroll-format';
import { Button, LoadProblem } from '../ui/basics';
import { FilterChips } from '../ui/fields';
import { PageHeader, Segmented } from '../ui/page';
import { useParam } from '../ui/use-param';
import { KIND } from './approval-text';
import { DecidedList, SHOWN_DAYS } from './DecidedList';
import { WaitingList } from './WaitingList';

type Tab = 'WAITING' | 'MANAGERS' | 'DECIDED';
const TABS: Record<Tab, string> = { WAITING: 'Waiting', MANAGERS: 'With managers', DECIDED: 'Decided' };
const KINDS: Record<Tab, readonly ApprovalKind[]> = {
  WAITING: APPROVAL_KINDS,
  MANAGERS: ['CORRECTION', 'LEAVE', 'PERMISSION'],
  // Another way of checking in, or opening the month again, settles these: that is no decision of this page.
  DECIDED: APPROVAL_KINDS.filter((kind) => kind !== 'NOTICE' && kind !== 'AFTER_LOCK'),
};
/** Only for a company that has this part. */
const isOfExtra = (kind: string) => kind === 'EXTRA_TIME' || kind === 'HOLIDAY_WORK';


/** Everything that waits for HR, in one list, what managers have to answer, and what was decided. */
export function ApprovalsPage() {
  const today = companyToday();
  const navigate = useNavigate();
  const [, setParams] = useSearchParams();
  const [tabInAddress, setTab] = useParam('tab');
  const [inAddress, setKind] = useParam('kind');
  const [shop, setShop] = useParam('shop', ALL_SHOPS);
  const [forWhom] = useParam('for');
  /** A person and a day. */
  const [open, setOpen] = useParam('open');
  const [leave, setLeave] = useParam('leave');
  const [permission, setPermission] = useParam('permission');
  const hasPermission = useHasPermission();
  const closesMonths = useClosesMonths();
  const shops = useHrShops();
  // Without leave managers decide nothing.
  const hasLeave = useLeaveAvailable(true).data?.available === true;
  const tab: Tab = tabInAddress === 'decided' ? 'DECIDED' : tabInAddress === 'managers' && hasLeave ? 'MANAGERS' : 'WAITING';
  const isDecided = tab === 'DECIDED';
  const tabs = (Object.keys(TABS) as Tab[]).filter((one) => hasLeave || one !== 'MANAGERS');
  // The number in the menu has read this already. Until it is here, a link to one of these kinds counts.
  const { data: everywhere } = useApprovalCounts();
  const hasExtra = everywhere ? everywhere.extra === true : isOfExtra(inAddress);
  const kinds = KINDS[tab].filter((one) => (hasLeave || one !== 'LEAVE') && (hasPermission || one !== 'PERMISSION') && (closesMonths || one !== 'AFTER_LOCK') && (hasExtra || !isOfExtra(one)));
  const kind = kinds.find((one) => one === inAddress);
  const forOwner = forWhom === 'owner' && tab === 'WAITING';
  const asked = { kind, shopId: shopIdOf(shop), forOwner };
  const counted = useApprovalCounts({ shopId: asked.shopId, forOwner, enabled: !isDecided });
  const counts = counted.data;
  useListAsCounted(counted);
  const [openPerson, openDate = ''] = open.split(':');

  function openLine({ id, kind: ofLine, employeeId, date }: { id: string; kind: ApprovalKind; employeeId: string; date: string | null }) {
    if (ofLine === 'LEAVE') return setLeave(id);
    if (ofLine === 'PERMISSION') return setPermission(id);
    if (date) return setOpen(`${employeeId}:${date}`);
    navigate(`/hr/employees/${employeeId}?tab=login`);
  }
  /** In one step: two changes of the address after each other would lose the first. */
  const showAll = () => setParams((now) => { const next = new URLSearchParams(now); for (const name of ['kind', 'shop', 'for']) next.delete(name); return next; });
  const list = { asked, onOpen: openLine, onShowAll: showAll };
  // Another list starts with nothing chosen.
  const which = `${kind} ${shop} ${forOwner}`;

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Approvals' }]}
        title="Approvals"
        subtitle={{
          WAITING: `What waits for HR about attendance and phones, since the first day of last month${hasLeave ? `, and every request for leave${hasPermission ? ' and permission' : ''}` : ''}. Who waits longest comes first.`,
          MANAGERS: 'Requests that a manager has to answer. You can decide in their place, and they are told.',
          DECIDED: `What ${hasLeave ? 'was decided about leave,' : 'HR decided about'} attendance and phones in the last ${SHOWN_DAYS} days, the newest first.`,
        }[tab]}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Segmented label="Which" value={TABS[tab]} onChange={(next) => setTab(tabs.find((one) => TABS[one] === next && one !== 'WAITING')?.toLowerCase() ?? null)} options={tabs.map((one) => TABS[one])} />
        <ShopField shops={shops} value={shop} onChange={setShop} />
      </div>
      {shops.isLoadingError && <LoadProblem what="list of shops" error={shops.error} onRetry={() => void shops.refetch()} />}
      <FilterChips<ApprovalKind | 'all'>
        label="Kind"
        value={kind ?? 'all'}
        onChange={(next) => setKind(next === 'all' ? null : next)}
        options={[
          { value: 'all', label: 'All', count: { WAITING: counts?.total, MANAGERS: counts?.withManagers, DECIDED: undefined }[tab] },
          ...kinds.map((value) => ({ value, label: KIND[value].many, count: tab === 'WAITING' ? counts?.kinds[value] : undefined })),
        ]}
      />
      {forOwner && (
        <div className="flex flex-wrap items-center gap-3">
          <p className="hr-sub">Only what waits for the Owner alone.</p>
          <Button look="secondary" size="small" onClick={showAll}>Show everything</Button>
        </div>
      )}
      {isDecided ? <DecidedList key={which} {...list} /> : <WaitingList key={`${tab} ${which}`} tab={tab} {...list} hasExtra={hasExtra} />}
      {openPerson && openDate && <DayDrawer key={open} employeeId={openPerson} date={dayIn(openDate, today)} onClose={() => setOpen(null)} />}
      {leave && <LeaveDrawer key={leave} id={leave} onClose={() => setLeave(null)} />}
      {permission && <PermissionDrawer key={permission} id={permission} onClose={() => setPermission(null)} />}
    </>
  );
}
