import { useState } from 'react';
import type { HrSetting, HrSettingLine } from '@/hooks/use-hr-settings';
import { formatDate } from '../data/dates';
import { Banner, Button, Card, CardTitle, Note } from '../ui/basics';
import { SETTINGS, sinceText } from './settings-text';

type SettingCardProps = {
  setting: HrSetting;
  mayChange: boolean;
  /** Left out: there is nothing else to choose. */
  onChange?: () => void;
  onTakeBack: (line: HrSettingLine) => void;
};

/** One setting: its value, since when, what is coming and what was before. */
export function SettingCard({ setting, mayChange, onChange, onTakeBack }: SettingCardProps) {
  const [showsEarlier, setShowsEarlier] = useState(false);
  const { now, coming, earlier, problem } = setting;
  const { title, about, button } = SETTINGS[setting.key];
  return (
    <Card>
      <CardTitle action={mayChange && onChange && <Button look="secondary" size="small" onClick={onChange}>{button}</Button>}>{title}</CardTitle>
      <div className="hr-sub flex flex-col gap-3 border-t border-hr-pressed px-4 py-3">
        <p className="text-hr-muted">{about}</p>
        <div>
          <p className="break-words font-semibold">{now.text}</p>
          <p className="hr-foot mt-1 text-hr-muted">{sinceText(now)}</p>
          {now.reason && <p className="mt-1 wrap-anywhere">Reason: {now.reason}</p>}
        </div>
        {setting.whoMayChange === 'NOBODY' && <Note icon="lock">{setting.key === 'CLOSE_FROM' ? 'A month was closed already, so this stays.' : 'There are balances or leave already, so this stays.'}</Note>}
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
