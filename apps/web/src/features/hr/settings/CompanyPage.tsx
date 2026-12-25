import { useState, type ComponentType } from 'react';
import { useHrSettings, type HrSetting, type HrSettingKey, type HrSettingLine } from '@/hooks/use-hr-settings';
import { useHrSetupAvailable } from '@/hooks/use-hr-setup';
import { hasPermission } from '@/lib/permissions';
import { isOwnerUser } from '@/lib/roles';
import { useAuthStore } from '@/store/authStore';
import { formatDate } from '../data/dates';
import { useHrCan, useNeedsRolesPage } from '../door/use-hr-can';
import { Banner, Button, ButtonLink, Card, CardTitle, Note } from '../ui/basics';
import { Loaded, PageHeader } from '../ui/page';
import { ContactDialog, CorrectionDaysDialog, ForgottenDialog, LeaveFromDialog, LeaveYearStartDialog, NewPhoneDialog, TakeBackSettingDialog, type SettingDialogProps } from './SettingDialogs';
import { SETTINGS, sinceText } from './settings-text';
import { SettingsTabs } from './SettingsTabs';

type Open = { setting: HrSetting; takingBack?: HrSettingLine };
/** The window in which each setting is changed. */
const DIALOGS: Record<HrSettingKey, ComponentType<SettingDialogProps>> = {
  NEW_PHONE: NewPhoneDialog, HR_CONTACT: ContactDialog,
  FORGOTTEN_CHECK_OUT: ForgottenDialog, CORRECTION_DAYS: CorrectionDaysDialog,
  LEAVE_YEAR_START: LeaveYearStartDialog, LEAVE_FROM: LeaveFromDialog,
};

/** The rules of the company for HR. */
export function CompanyPage() {
  return (
    <>
      <PageHeader crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Settings' }, { label: 'Company' }]} title="Company settings" subtitle="The rules of HR for the whole company. Each change needs a reason, and stands in the change history." />
      <SettingsTabs />
      <SettingCards group="COMPANY" />
      <Elsewhere />
    </>
  );
}

/** The settings of one page: each with its value, since when, what is coming and what was before. */
export function SettingCards({ group }: { group: (typeof SETTINGS)[HrSettingKey]['group'] }) {
  const settings = useHrSettings();
  const isOwner = isOwnerUser(useAuthStore((s) => s.user));
  const { changePeople } = useHrCan();
  const [open, setOpen] = useState<Open | null>(null);
  const close = () => setOpen(null);
  const ChangeDialog = open && DIALOGS[open.setting.key];
  return (
    <>
      <Loaded query={settings}>
        {/* A newer server can send a setting that this page does not know yet. */}
        {(list) => (list ?? []).filter(({ key }) => SETTINGS[key]?.group === group).map((setting) => (
          <SettingCard
            key={setting.key}
            setting={setting}
            mayChange={changePeople && setting.whoMayChange !== 'NOBODY' && (setting.whoMayChange === 'HR' || isOwner)}
            onChange={() => setOpen({ setting })}
            onTakeBack={(takingBack) => setOpen({ setting, takingBack })}
          />
        ))}
      </Loaded>
      {open?.takingBack && <TakeBackSettingDialog setting={open.setting} line={open.takingBack} onClose={close} />}
      {open && !open.takingBack && ChangeDialog && <ChangeDialog setting={open.setting} onClose={close} />}
    </>
  );
}

function SettingCard({ setting, mayChange, onChange, onTakeBack }: { setting: HrSetting; mayChange: boolean; onChange: () => void; onTakeBack: (line: HrSettingLine) => void }) {
  const [showsEarlier, setShowsEarlier] = useState(false);
  const { now, coming, earlier, problem } = setting;
  const { title, about, button } = SETTINGS[setting.key];
  return (
    <Card>
      <CardTitle action={mayChange && <Button look="secondary" size="small" onClick={onChange}>{button}</Button>}>{title}</CardTitle>
      <div className="hr-sub flex flex-col gap-3 border-t border-hr-pressed px-4 py-3">
        <p className="text-hr-muted">{about}</p>
        <div>
          <p className="break-words font-semibold">{now.text}</p>
          <p className="hr-foot mt-1 text-hr-muted">{sinceText(now)}</p>
          {now.reason && <p className="mt-1 wrap-anywhere">Reason: {now.reason}</p>}
        </div>
        {setting.whoMayChange === 'NOBODY' && <Note icon="lock">There are balances already, so this stays.</Note>}
        {problem === 'CONTACT_NOT_VALID' && <Banner tone="warning" title={`${now.text} no longer works for HR`} message="The Owner gets the notices until you name somebody else." />}
        {coming.map((line) => (
          <div key={line.id} className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1 basis-[280px]">
              <p className="break-words">From {formatDate(line.from!)}: <span className="font-semibold">{line.text}</span></p>
              <p className="hr-foot mt-1 text-hr-muted">Set by {line.by}</p>
              <p className="mt-1 wrap-anywhere">Reason: {line.reason}</p>
            </div>
            {mayChange && <Button look="secondary" size="small" aria-label={`Take back the change from ${formatDate(line.from!)}`} onClick={() => onTakeBack(line)}>Take it back</Button>}
          </div>
        ))}
        {earlier.length > 0 && (
          <div>
            <Button look="secondary" size="small" aria-expanded={showsEarlier} onClick={() => setShowsEarlier(!showsEarlier)}>{showsEarlier ? 'Hide earlier values' : 'Show earlier values'}</Button>
            {showsEarlier && (
              <ul className="mt-3 flex flex-col gap-3">
                {earlier.map((line) => (
                  <li key={line.id}>
                    <p className="break-words">From {formatDate(line.from!)}: {line.text}</p>
                    <p className="hr-foot mt-1 wrap-anywhere text-hr-muted">Set by {line.by}. Reason: {line.reason}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}

/** Settings of HR that have a page of their own. */
function Elsewhere() {
  const user = useAuthStore((s) => s.user);
  const hasShops = useHrSetupAvailable(hasPermission(user, 'employee:read')).data === true;
  const hasRoles = useNeedsRolesPage();
  if (!hasShops && !hasRoles) return null;
  return (
    <Card>
      <CardTitle>On their own pages</CardTitle>
      <div className="flex flex-wrap gap-3 border-t border-hr-pressed px-4 py-3">
        {hasShops && <ButtonLink look="secondary" size="small" to="/hr/roster/shops">Shops and check-in rules</ButtonLink>}
        {hasRoles && <ButtonLink look="secondary" size="small" to="/hr/settings/roles">Roles</ButtonLink>}
      </div>
    </Card>
  );
}
