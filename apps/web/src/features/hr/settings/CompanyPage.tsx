import { useState, type ComponentType } from 'react';
import { useHrSettings, type HrSetting, type HrSettingKey, type HrSettingLine } from '@/hooks/use-hr-settings';
import { useHrSetupAvailable } from '@/hooks/use-hr-setup';
import { hasPermission } from '@/lib/permissions';
import { isOwnerUser } from '@/lib/roles';
import { useAuthStore } from '@/store/authStore';
import { useHrCan, useNeedsRolesPage } from '../door/use-hr-can';
import { ButtonLink, Card, CardTitle } from '../ui/basics';
import { Loaded, PageHeader } from '../ui/page';
import { CloseFromDialog, ContactDialog, CorrectionDaysDialog, DecidesDialog, FaceCheckDialog, ForgottenDialog, LeaveFromDialog, LeaveYearStartDialog, NewPhoneDialog, NotEnoughLeaveDialog, PermissionLimitsDialog, TakeBackSettingDialog, UnansweredDialog, type SettingDialogProps } from './SettingDialogs';
import { SettingCard } from './SettingCard';
import { SETTINGS } from './settings-text';
import { SettingsTabs } from './SettingsTabs';

type Open = { setting: HrSetting; takingBack?: HrSettingLine };
/** The window in which each setting is changed. Null: it stands on another page. */
const DIALOGS: Record<HrSettingKey, ComponentType<SettingDialogProps> | null> = {
  PAY_DAY: null,
  NEW_PHONE: NewPhoneDialog, HR_CONTACT: ContactDialog,
  FORGOTTEN_CHECK_OUT: ForgottenDialog, CORRECTION_DAYS: CorrectionDaysDialog, FACE_CHECK: FaceCheckDialog,
  LEAVE_YEAR_START: LeaveYearStartDialog, LEAVE_FROM: LeaveFromDialog, NOT_ENOUGH_LEAVE: NotEnoughLeaveDialog,
  DECIDES_LEAVE: DecidesDialog, DECIDES_CORRECTION: DecidesDialog, DECIDES_PERMISSION: DecidesDialog, PERMISSION_LIMITS: PermissionLimitsDialog, UNANSWERED: UnansweredDialog, CLOSE_FROM: CloseFromDialog,
  DAYS_FROM: null, ONE_DAY_PAY: null, CUT_LATE: null, PAYROLL_APPROVAL: null,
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
