import { router, type Href } from 'expo-router';
import { Notice } from '@/components/crm/bits';
import { Button } from '@/components/ui';
import { useUnsentSteps } from '@/hooks/use-crm-steps';
import { stepTitle, unsentWords } from '@/lib/crm/steps';
import { NOT_SENT_PAGE } from '@/lib/waiting-rules';

/** What is not sent yet: all of it, or of one lead. A refused one is for the person to settle. */
export function UnsentNotice({ leadId }: { leadId?: string }) {
  const rows = (useUnsentSteps().data ?? []).filter((row) => !leadId || row.leadId === leadId);
  if (rows.length === 0) return null;
  const refused = rows.some((row) => row.state === 'conflict');
  const text = refused ? 'The server did not accept something. Look at it.' : leadId ? rows.map(stepTitle).join('\n') : 'It goes by itself once you are online.';
  return (
    <Notice tone={refused ? 'warning' : 'info'} title={unsentWords(rows.length)} text={text}>
      {refused || !leadId ? <Button label="Show" variant="secondary" size="sm" fullWidth={false} onPress={() => router.push(NOT_SENT_PAGE as Href)} /> : null}
    </Notice>
  );
}
