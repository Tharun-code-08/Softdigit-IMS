import { StyleSheet, View } from 'react-native';
import { Buttons, Section, Statuses, Words } from '@/components/kit/Parts';
import { Button } from '@/components/ui';
import { useGstinLookup } from '@/hooks/use-gstin-lookup';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatDate } from '@/lib/format';
import { cleanGstin, gstinProblem, gstinStatus, isActiveGstin, type GstinDetails } from '@/lib/gstin';
import { useIsOnline } from '@/lib/network';
import { spacing } from '@/theme';

/**
 * "Check on the GST portal" below a GSTIN: whose it is, whether it is still active, and the address, to fill in. There is no button where the server cannot ask the portal
 * for this company, or this person may not.
 */
export function GstinCheck({ gstin, disabled, onUse }: {
  gstin: string;
  disabled: boolean;
  onUse: (details: GstinDetails) => void;
}) {
  const isOffered = useMobileConfig({ passive: true }).data?.gstPortal === true;
  const isReadOnly = useReadOnlyPlan();
  const isOnline = useIsOnline();
  const { data, error, variables, isPending, mutate } = useGstinLookup();
  if (!isOffered || isReadOnly) return null;
  const typed = cleanGstin(gstin);
  // What was said of another one goes as soon as this one is typed.
  const found = data && data.gstin === typed ? data : null;
  const problem = error && variables === typed ? getApiErrorMessage(error, 'Could not check this GSTIN on the GST portal.') : null;
  return (
    <View style={styles.part}>
      <Button
        label="Check on the GST portal"
        icon="shield-checkmark-outline"
        variant="secondary"
        size="sm"
        fullWidth={false}
        onPress={() => mutate(typed)}
        loading={isPending}
        disabled={disabled || isPending || !isOnline || typed === '' || gstinProblem(typed) !== undefined}
      />
      {problem ? <Words>{problem}</Words> : null}
      {found ? (
        <Section warning={!isActiveGstin(found)}>
          <Words tone="strong">{found.legalName}</Words>
          <Statuses statuses={[gstinStatus(found)]} />
          {found.tradeName && found.tradeName !== found.legalName ? <Words>{`Trade name: ${found.tradeName}`}</Words> : null}
          {found.kind ? <Words tone="muted">{found.kind}</Words> : null}
          <Words tone="muted">{[found.street, found.city, found.state, found.postalCode].filter(Boolean).join(', ')}</Words>
          {isActiveGstin(found) ? (
            <Buttons><Button label="Use these details" variant="secondary" size="sm" fullWidth={false} disabled={disabled} onPress={() => onUse(found)} /></Buttons>
          ) : (
            <Words>{`This GSTIN is not active${found.cancelledOn ? ` (cancelled ${formatDate(found.cancelledOn)})` : ''}. The portal refuses e-invoices and e-way bills to it.`}</Words>
          )}
        </Section>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({ part: { gap: spacing.sm, marginBottom: spacing.md } });
