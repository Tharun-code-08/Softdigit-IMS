import { cn } from '@/lib/cn';
import { useHr, useHrSave } from '../api/hooks';
import { Card } from '../ui/basics';
import { Switch } from '../ui/fields';
import { HrIcon } from '../ui/icons';
import { Loaded, PageHeader } from '../ui/page';
import { SettingsTabs } from './shared';

export function SettingsPage() {
  const parts = useHr('parts');
  const save = useHrSave('setPart');
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Settings', to: '/hr/settings' }, { label: 'HR parts' }]}
        title="HR parts"
        subtitle="Turn each part on when it is ready. The phone app shows only the parts that are on."
      />
      <SettingsTabs />
      <Loaded query={parts}>
        {(list) => list.map((part) => (
          <Card key={part.id} className="p-5">
            <div className="flex items-start gap-4">
              <div className="flex-1"><h2 className="hr-headline">{part.name}</h2><p className="hr-sub mt-0.5 text-hr-muted">{part.about}</p></div>
              <Switch
                label={part.name}
                checked={part.on}
                disabled={save.busy || (!part.on && part.checks.some((check) => !check.ok))}
                onChange={(on) => save.mutate({ id: part.id, on })}
              />
            </div>
            <ul className="hr-sub mt-3 flex flex-col gap-3.5">
              {part.checks.map((check) => (
                <li key={check.text} className={cn('flex items-center gap-2.5', !check.ok && 'text-hr-muted')}>
                  <HrIcon name={check.ok ? 'check-circle' : 'x-circle'} size={18} aria-label={check.ok ? 'Ready' : 'Not ready'} className={cn('shrink-0', check.ok && 'text-hr-success')} />
                  {check.text}
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </Loaded>
    </>
  );
}
