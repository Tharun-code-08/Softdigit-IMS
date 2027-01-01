import { useState } from 'react';
import { toast } from 'sonner';
import { FormErrorBanner, QueryState } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { getApiErrorMessage } from '@/lib/api-error';
import { Panel } from '../components/bits';
import { useGoBack, useSetupVersions } from '../hooks';
import { whenText } from '../when';
import { count } from '../words';

/** What was saved before, and the way back to it. `version` is the one that is live. */
export function Versions({ version }: { version: number }) {
  const [shown, setShown] = useState(false);
  return (
    <Panel title="Earlier versions" action={<Button type="button" size="sm" variant="ghost" aria-expanded={shown} onClick={() => setShown(!shown)}>{shown ? 'Hide' : 'Show'}</Button>}>
      <p className="text-sm text-muted-foreground">Every change is kept as a version. Going back changes only the parts on this page. What came later is switched off, not lost.</p>
      {shown ? <List version={version} /> : null}
    </Panel>
  );
}

function List({ version }: { version: number }) {
  const versions = useSetupVersions();
  const back = useGoBack();
  const [asking, setAsking] = useState<number | null>(null);
  const go = (to: number) => back.mutate({ version, to }, { onSuccess: ({ moved }) => toast.success(moved > 0 ? `Done. ${count(moved, 'deal')} moved back` : 'Done. The earlier settings work again') });
  return (
    <div className="mt-3">
      <QueryState query={versions} what="versions" rows={3} cols={2} isEmpty={() => false}>
        {(data) => (
          <ul className="divide-y divide-border text-sm">
            {data.filter((one) => one.version < version).map((one) => (
              <li key={one.version} className="flex flex-wrap items-center gap-2 py-2">
                <span className="min-w-0 flex-1"><span className="font-medium">Version {one.version}</span><span className="block text-muted-foreground">{[one.publishedAt ? whenText(one.publishedAt) : '', one.by, one.reason].filter(Boolean).join(' · ')}</span></span>
                {asking === one.version
                  ? <><Button type="button" size="sm" loading={back.isPending} onClick={() => go(one.version)}>Go back to version {one.version}</Button><Button type="button" size="sm" variant="ghost" onClick={() => setAsking(null)}>Cancel</Button></>
                  : <Button type="button" size="sm" variant="outline" aria-label={`Use version ${one.version} again`} onClick={() => { back.reset(); setAsking(one.version); }}>Go back</Button>}
              </li>
            ))}
            {data.every((one) => one.version >= version) ? <li className="py-2 text-muted-foreground">There is no earlier version.</li> : null}
          </ul>
        )}
      </QueryState>
      <FormErrorBanner message={back.error ? getApiErrorMessage(back.error, 'Could not go back') : ''} />
    </div>
  );
}
