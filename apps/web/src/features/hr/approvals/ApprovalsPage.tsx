import { useNavigate, useSearchParams } from 'react-router-dom';
import { APPROVAL_KINDS, useApprovalCounts, useListAsCounted, type ApprovalKind } from '@/hooks/use-hr-approvals';
import { useHrShops } from '@/hooks/use-hr-setup';
import { dayIn } from '../attendance/clock';
import { DayDrawer } from '../attendance/DayDrawer';
import { ALL_SHOPS, ShopField, shopIdOf } from '../attendance/ShopField';
import { companyToday } from '../payroll/payroll-format';
import { Button, LoadProblem } from '../ui/basics';
import { FilterChips } from '../ui/fields';
import { PageHeader, Segmented } from '../ui/page';
import { useParam } from '../ui/use-param';
import { KIND } from './approval-text';
import { DecidedList, SHOWN_DAYS } from './DecidedList';
import { WaitingList } from './WaitingList';

/** Only for a company that has this part. */
const isOfExtra = (kind: string) => kind === 'EXTRA_TIME' || kind === 'HOLIDAY_WORK';

const TABS = ['Waiting', 'Decided'] as const;

/** Everything about attendance that waits for HR, in one list, and what HR has decided. */
export function ApprovalsPage() {
  const today = companyToday();
  const navigate = useNavigate();
  const [, setParams] = useSearchParams();
  const [tab, setTab] = useParam('tab');
  const [inAddress, setKind] = useParam('kind');
  const [shop, setShop] = useParam('shop', ALL_SHOPS);
  const [forWhom] = useParam('for');
  /** A person and a day. */
  const [open, setOpen] = useParam('open');
  const shops = useHrShops();
  const isDecided = tab === 'decided';
  // The number in the menu has read this already. Until it is here, a link to one of these kinds counts.
  const { data: everywhere } = useApprovalCounts();
  const hasExtra = everywhere ? everywhere.extra === true : isOfExtra(inAddress);
  // Another way of checking in settles NOTICE, and that is no decision of this page.
  const kinds = APPROVAL_KINDS.filter((one) => (one !== 'NOTICE' || !isDecided) && (hasExtra || !isOfExtra(one)));
  const kind = kinds.find((one) => one === inAddress);
  const forOwner = forWhom === 'owner' && !isDecided;
  const asked = { kind, shopId: shopIdOf(shop), forOwner };
  const counted = useApprovalCounts({ shopId: asked.shopId, forOwner, enabled: !isDecided });
  const counts = counted.data;
  useListAsCounted(counted);
  const [openPerson, openDate = ''] = open.split(':');

  const openLine = ({ employeeId, date }: { employeeId: string; date: string | null }) => (date ? setOpen(`${employeeId}:${date}`) : navigate(`/hr/employees/${employeeId}?tab=login`));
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
        subtitle={isDecided
          ? `What HR decided about attendance and phones in the last ${SHOWN_DAYS} days, the newest first.`
          : 'What waits for HR about attendance and phones, since the first day of last month. Who waits longest comes first.'}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Segmented label="Which" value={isDecided ? 'Decided' : 'Waiting'} onChange={(next) => setTab(next === 'Decided' ? 'decided' : null)} options={TABS} />
        <ShopField shops={shops} value={shop} onChange={setShop} />
      </div>
      {shops.isLoadingError && <LoadProblem what="list of shops" error={shops.error} onRetry={() => void shops.refetch()} />}
      <FilterChips<ApprovalKind | 'all'>
        label="Kind"
        value={kind ?? 'all'}
        onChange={(next) => setKind(next === 'all' ? null : next)}
        options={[
          { value: 'all', label: 'All', count: isDecided ? undefined : counts?.total },
          ...kinds.map((value) => ({ value, label: KIND[value].many, count: isDecided ? undefined : counts?.kinds[value] })),
        ]}
      />
      {forOwner && (
        <div className="flex flex-wrap items-center gap-3">
          <p className="hr-sub">Only what waits for the Owner alone.</p>
          <Button look="secondary" size="small" onClick={showAll}>Show everything</Button>
        </div>
      )}
      {isDecided ? <DecidedList key={which} {...list} /> : <WaitingList key={which} {...list} hasExtra={hasExtra} />}
      {openPerson && openDate && <DayDrawer key={open} employeeId={openPerson} date={dayIn(openDate, today)} onClose={() => setOpen(null)} />}
    </>
  );
}
