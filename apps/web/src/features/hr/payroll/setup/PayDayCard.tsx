import { useState } from 'react';
import { useHrSettings, type HrSettingLine } from '@/hooks/use-hr-settings';
import { SettingCard } from '../../settings/SettingCard';
import { PayDayDialog, TakeBackSettingDialog } from '../../settings/SettingDialogs';

/** The day on which salaries are due. An older server does not send it. The other settings of the page say when the list did not load. */
export function PayDayCard({ mayChange }: { mayChange: boolean }) {
  const setting = useHrSettings().data?.find(({ key }) => key === 'PAY_DAY');
  const [open, setOpen] = useState<{ takingBack?: HrSettingLine } | null>(null);
  const close = () => setOpen(null);
  if (!setting) return null;
  return (
    <>
      <SettingCard setting={setting} mayChange={mayChange} onChange={() => setOpen({})} onTakeBack={(takingBack) => setOpen({ takingBack })} />
      {open?.takingBack && <TakeBackSettingDialog setting={setting} line={open.takingBack} onClose={close} />}
      {open && !open.takingBack && <PayDayDialog setting={setting} onClose={close} />}
    </>
  );
}
