import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useUpdateBackupSchedule, type BackupFrequency, type BackupStatus } from '@/hooks/use-backups';
import { planDisplayName, type PricingVersion } from '@/lib/plans';

const selectClass = 'h-10 w-full rounded-md border border-input bg-background px-3 text-sm';

function when(iso: string | null | undefined) {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/**
 * Scheduled backups (B1.3): daily or weekly, keeping the newest N. They are encrypted
 * like every backup and stored on the server; backups taken by hand are never pruned.
 */
/** automationAllowed: scheduled backups are Plus only; on other plans the card says so instead of offering a schedule. */
export function BackupScheduleCard({ status, automationAllowed = true, version = 'legacy' }: { status: BackupStatus; automationAllowed?: boolean; version?: PricingVersion }) {
  const save = useUpdateBackupSchedule();
  const [frequency, setFrequency] = useState<BackupFrequency>('off');
  const [keep, setKeep] = useState('7');
  const schedule = status.schedule;
  useEffect(() => {
    if (!schedule) return;
    setFrequency(schedule.frequency);
    setKeep(String(schedule.keep));
  }, [schedule]);
  if (!schedule) return null;
  if (!automationAllowed) {
    return (
      <Card data-testid="backup-schedule">
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Scheduled backups</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm text-muted-foreground">
          <p>Daily or weekly backups, and backups to Google Drive, are part of the {planDisplayName('PLUS', version)} plan. You can still create a backup by hand below.</p>
          <Button asChild variant="outline" size="sm">
            <Link to="/upgrade">Upgrade to {planDisplayName('PLUS', version)}</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  const last = status.lastScheduled;
  const keepNumber = Number(keep);
  const keepValid = Number.isInteger(keepNumber) && keepNumber >= 1 && keepNumber <= 60;

  return (
    <Card data-testid="backup-schedule">
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Scheduled backups</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {status.encryptionReady === false ? (
          <p role="alert" className="text-amber-700 dark:text-amber-300">Backup encryption is not set up on the server, so backups cannot be scheduled yet.</p>
        ) : null}
        {frequency !== 'off' && last?.status === 'FAILED' ? (
          <p role="alert" className="text-destructive">The last scheduled backup failed ({when(last.startedAt)}): {last.errorMessage ?? 'unknown error'}.</p>
        ) : null}
        <form
          className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
          onSubmit={(event) => {
            event.preventDefault();
            if (keepValid) save.mutate({ frequency, keep: keepNumber });
          }}
        >
          <div className="space-y-1">
            <Label htmlFor="backup-frequency">How often</Label>
            <select id="backup-frequency" className={selectClass} value={frequency} onChange={(e) => setFrequency(e.target.value as BackupFrequency)}>
              <option value="off">Off</option>
              <option value="daily">Every day</option>
              <option value="weekly">Every week</option>
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="backup-keep">Copies to keep</Label>
            <Input id="backup-keep" type="number" min={1} max={60} value={keep} onChange={(e) => setKeep(e.target.value)} aria-invalid={!keepValid} />
          </div>
          <Button type="submit" disabled={!keepValid || save.isPending || (frequency !== 'off' && status.encryptionReady === false)}>
            Save schedule
          </Button>
        </form>
        <p className="text-xs text-muted-foreground">
          {schedule.frequency === 'off'
            ? 'No scheduled backups. Backups you create below are kept until you delete them.'
            : `Last scheduled backup: ${last ? `${when(last.completedAt ?? last.startedAt)} (${last.status.toLowerCase()})` : 'not run yet; the first starts within the hour'}. Older scheduled copies beyond ${schedule.keep} are deleted; backups you create by hand are kept.`}
        </p>
      </CardContent>
    </Card>
  );
}
