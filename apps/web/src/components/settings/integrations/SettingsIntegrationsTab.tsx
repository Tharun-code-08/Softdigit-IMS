import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { integrationKeys, integrationsApi, SYNC_ENTITIES } from '@/api/integrations';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { useSubscription } from '@/hooks/use-subscription';
import { ConnectionsCard } from './ConnectionsCard';
import { ExecutionsCard } from './ExecutionsCard';
import { SecretsCard } from './SecretsCard';
import { SyncsCard } from './SyncsCard';

/**
 * Settings → Integrations (#195): the company's connections, vault secrets,
 * syncs and what they did. Anyone with api:manage sees them; changing them
 * needs a plan with integrations, so a company that downgrades still sees what
 * it set up.
 */
export function SettingsIntegrationsTab() {
  const { data: subscription } = useSubscription();
  const canChange = subscription?.features?.integrations !== false;
  const secrets = useQuery({ queryKey: integrationKeys.secrets, queryFn: integrationsApi.secrets });
  const connections = useQuery({ queryKey: integrationKeys.connections, queryFn: integrationsApi.connections });
  return (
    <div className="space-y-4">
      {!canChange && (
        <Card>
          <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-6">
            <p className="text-sm text-muted-foreground">Integrations need a paid plan. You can still see what is set up here.</p>
            <Button asChild size="sm">
              <Link to="/upgrade">Upgrade</Link>
            </Button>
          </CardContent>
        </Card>
      )}
      <ConnectionsCard canChange={canChange} secrets={(secrets.data ?? []).map((s) => s.name)} />
      <SyncsCard canChange={canChange} connections={(connections.data ?? []).filter((c) => SYNC_ENTITIES[c.kind]?.length)} />
      <SecretsCard canChange={canChange} secrets={secrets} />
      <ExecutionsCard canChange={canChange} />
    </div>
  );
}

export default SettingsIntegrationsTab;
