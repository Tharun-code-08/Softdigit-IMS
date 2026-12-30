import { useState } from 'react';
import { useHrSettings, type HrSetting, type HrSettingKey, type HrSettingLine } from '@/hooks/use-hr-settings';
import { useLocalBodies, usePaySetup, type PaySetup } from '@/hooks/use-pay-setup';
import { useSalaryComponents } from '@/hooks/use-payroll';
import { hasPermission } from '@/lib/permissions';
import { isOwnerUser } from '@/lib/roles';
import { useAuthStore } from '@/store/authStore';
import { inOneLine } from '../../job/job-text';
import { SettingCard } from '../../settings/SettingCard';
import { ApprovalDialog, CutLateDialog, DaysDialog, OneDayPayDialog, TakeBackSettingDialog } from '../../settings/SettingDialogs';
import { ButtonLink, Card, CardTitle, EmptyState } from '../../ui/basics';
import { Loaded, PageHeader } from '../../ui/page';
import { useParam } from '../../ui/use-param';
import { companyToday } from '../payroll-format';
import { OpeningCard } from '../opening/OpeningCard';
import { PayrollTabs } from '../PayrollTabs';
import { AccountsCard } from './AccountsCard';
import { BankConnectionCard } from './BankConnectionCard';
import { NumbersCard } from './NumbersCard';
import { PayDayCard } from './PayDayCard';
import { PlacesCard } from './PlacesCard';
import { firstMonths } from './setup-text';
import { StartCard } from './StartCard';

/** What the new payroll needs before it can start, and its start. */
export function PaySetupPage() {
  const setup = usePaySetup();
  return (
    <>
      <PageHeader crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Payroll', to: '/hr/payroll' }, { label: 'Pay setup' }]} title="Pay setup" subtitle="What the new payroll needs before it can start." />
      <PayrollTabs />
      <Loaded query={setup}>
        {(data) => (data
          ? <Cards setup={data} />
          : <EmptyState icon="file" title="The new payroll is not switched on" body="Once it is switched on for your company, you enter here what it needs before it can start." action={<ButtonLink to="/hr/payroll">Open payroll</ButtonLink>} />)}
      </Loaded>
    </>
  );
}

/** `setup` is about the month of the server. The one that somebody chose stands in the address, and only until the start. */
function Cards({ setup }: { setup: PaySetup }) {
  const mayChange = useAuthStore((s) => hasPermission(s.user, 'payroll:manage'));
  const bodies = useLocalBodies();
  const [months] = useState(() => firstMonths(companyToday()));
  const [asked, setMonth] = useParam('month');
  const chosen = !setup.firstMonth && months.some(({ value }) => value === asked) ? asked : '';
  return (
    <>
      <StartCard firstMonth={setup.firstMonth} month={chosen || setup.month} asked={chosen} months={months} onMonth={setMonth} />
      <PayDayCard mayChange={mayChange} />
      <BankConnectionCard />
      <PartsCard />
      <SettingsCards mayChange={mayChange} />
      <OpeningCard asked={chosen} />
      <Loaded query={bodies}>
        {(data) => (
          <>
            <NumbersCard setup={setup} shops={data.shops} mayChange={mayChange} />
            <AccountsCard mayChange={mayChange} />
            <PlacesCard bodies={data} month={chosen || setup.month} mayChange={mayChange} />
          </>
        )}
      </Loaded>
    </>
  );
}

function PartsCard() {
  const parts = useSalaryComponents();
  return (
    <Card>
      <CardTitle action={<ButtonLink look="secondary" size="small" to="/hr/payroll/components">Open pay parts</ButtonLink>}>Pay parts</CardTitle>
      <div className="hr-sub flex flex-col gap-3 border-t border-hr-pressed px-4 py-3">
        <p className="text-hr-muted">Each earning and deduction needs a kind, which says how it counts for PF and ESI.</p>
        <Loaded query={parts}>
          {(all) => {
            const open = all.filter(({ isActive, kind }) => isActive && !kind).map(({ name }) => name);
            if (open.length) return <p className="break-words font-semibold">{inOneLine(open)} {open.length === 1 ? 'has' : 'have'} no kind yet.</p>;
            return <p>{all.length ? 'Every active pay part has a kind.' : 'There are no pay parts yet.'}</p>;
          }}
        </Loaded>
      </div>
    </Card>
  );
}

const DIALOGS = { DAYS_FROM: DaysDialog, ONE_DAY_PAY: OneDayPayDialog, CUT_LATE: CutLateDialog, PAYROLL_APPROVAL: ApprovalDialog };
const PAY_SETTINGS = Object.keys(DIALOGS) as (keyof typeof DIALOGS)[];

/** The settings of payroll. A server that does not know one of them does not send it. */
function SettingsCards({ mayChange }: { mayChange: boolean }) {
  const settings = useHrSettings();
  const isOwner = useAuthStore((s) => isOwnerUser(s.user));
  const [open, setOpen] = useState<{ setting: HrSetting; takingBack?: HrSettingLine } | null>(null);
  const close = () => setOpen(null);
  const ChangeDialog = open && DIALOGS[open.setting.key as keyof typeof DIALOGS];
  return (
    <>
      <Loaded query={settings}>
        {(list) => PAY_SETTINGS.map((key) => {
          const find = (wanted: HrSettingKey) => list?.find((one) => one.key === wanted);
          const [setting, days] = [find(key), find('DAYS_FROM')];
          // Typed days make no use of these two.
          const isOfAttendance = key === 'ONE_DAY_PAY' || key === 'CUT_LATE';
          if (isOfAttendance && !(days && [days.now, ...days.coming].some(({ value }) => value === 'ATTENDANCE'))) return null;
          // An older server has only one way to get the days, so nothing is left to choose after it.
          const isChosen = key === 'DAYS_FROM' && setting?.now.value !== null && !find('ONE_DAY_PAY');
          return setting && (
            <SettingCard
              key={key} setting={setting} mayChange={mayChange && (setting.whoMayChange === 'HR' || isOwner)}
              onChange={isChosen ? undefined : () => setOpen({ setting })} onTakeBack={(takingBack) => setOpen({ setting, takingBack })}
            />
          );
        })}
      </Loaded>
      {open?.takingBack && <TakeBackSettingDialog setting={open.setting} line={open.takingBack} onClose={close} />}
      {open && ChangeDialog && !open.takingBack && <ChangeDialog setting={open.setting} onClose={close} />}
    </>
  );
}
