import { useRef, type ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, View, type ScrollViewInstance } from 'react-native';
import { HrBankConnection } from '@/components/hr/HrBankConnection';
import { HrBookAccounts } from '@/components/hr/HrBookAccounts';
import { HrRow } from '@/components/hr/HrLinks';
import { HrNotUpToDate, HrSection, HrText } from '@/components/hr/HrParts';
import { HrPayNumbers } from '@/components/hr/HrPayNumbers';
import { HrPayPlaces } from '@/components/hr/HrPayPlaces';
import { HrNewPayroll } from '@/components/hr/HrPayrollGate';
import { HrPayScroll } from '@/components/hr/HrPayScroll';
import { HrPayStart } from '@/components/hr/HrPayStart';
import { HrSettingCards } from '@/components/hr/HrSettingCards';
import { StaleNotice } from '@/components/StaleNotice';
import { Screen } from '@/components/ui';
import { useHrSender } from '@/hooks/use-hr-answers';
import { useOpeningTotals } from '@/hooks/use-hr-pay-opening';
import { usePayPlaces } from '@/hooks/use-hr-pay-setup';
import { useAskedMonth, usePayParts, usePayRights } from '@/hooks/use-hr-payroll';
import { useHrSettings } from '@/hooks/use-hr-setup';
import { getApiErrorMessage } from '@/lib/api-error';
import { PAY_SETUP_CHANGES } from '@/lib/hr/hr-keys';
import { openingPath, PAY_PARTS_PATH } from '@/lib/hr/hr-pages';
import { withoutKindText } from '@/lib/hr/part-form';
import { paySettingKeys } from '@/lib/hr/pay-settings';
import { placeOf, SETUP_WORDS, type SetupPlace } from '@/lib/hr/pay-setup-form';
import type { OpenPoint, PaySetup } from '@/lib/hr/pay-types';
import { missingTotalsText, TOTALS_WORDS } from '@/lib/hr/totals-form';
import { colors, spacing } from '@/theme';

/** What the new payroll needs before it can start, and its start. */
export default function HrPaySetupScreen() {
  return (
    <Screen style={styles.screen}>
      <HrNewPayroll page="setup">{(setup) => <Setup setup={setup} />}</HrNewPayroll>
    </Screen>
  );
}

function Setup({ setup }: { setup: PaySetup }) {
  const { changes, isOwner } = usePayRights();
  const { months, asked, setMonth } = useAskedMonth(setup.firstMonth);
  const places = usePayPlaces();
  const settings = useHrSettings();
  // All of the page has one version, so nothing else is opened while a change is under way or read again.
  const sender = useHrSender(PAY_SETUP_CHANGES);
  const scroller = useRef<ScrollViewInstance>(null);
  /** Where each part of the page begins. */
  const begins = useRef<Partial<Record<SetupPlace, number>>>({});

  const part = (place: SetupPlace, children: ReactNode) => (
    <View
      style={styles.part}
      onLayout={({ nativeEvent }) => {
        begins.current[place] = nativeEvent.layout.y;
      }}
    >
      {children}
    </View>
  );
  function onHere(point: OpenPoint) {
    const place = placeOf(point);
    return place ? () => scroller.current?.scrollTo({ y: begins.current[place] ?? 0, animated: true }) : null;
  }

  return (
    <HrPayScroll scroller={scroller}>
      <HrPayStart setup={setup} months={months} asked={asked} onMonth={setMonth} onHere={onHere} sender={sender} />
      {part('SETTINGS', <HrSettingCards keys={paySettingKeys(settings.data ?? [])} mayChange={changes} />)}
      <Parts />
      <Opening month={asked} />
      {places.data ? (
        <>
          <HrNotUpToDate query={places} />
          {part('NUMBERS', <HrPayNumbers setup={setup} shops={places.data.shops} mayChange={changes} sender={sender} />)}
          {part('PLACES', <HrPayPlaces bodies={places.data} month={asked || setup.month} mayChange={changes} sender={sender} />)}
        </>
      ) : places.isError ? <StaleNotice message={getApiErrorMessage(places.error, 'Could not load the places and shops.')} onRetry={() => void places.refetch()} /> : <ActivityIndicator color={colors.primary} />}
      {part('ACCOUNTS', <HrBookAccounts mayChange={changes} isOwner={isOwner} sender={sender} />)}
      <HrBankConnection />
    </HrPayScroll>
  );
}

/** Each pay part in use needs a kind. */
function Parts() {
  const query = usePayParts();
  return (
    <HrSection title="Pay parts">
      <HrText tone="muted">{SETUP_WORDS.parts}</HrText>
      {query.data ? <HrText tone="strong">{withoutKindText(query.data)}</HrText> : query.isError ? <StaleNotice message="Could not load the pay parts." onRetry={() => void query.refetch()} /> : null}
      <HrRow title="Open pay parts" to={PAY_PARTS_PATH} />
    </HrSection>
  );
}

/** How many people have no opening totals. `month`: the one that somebody chose, or ''. */
function Opening({ month }: { month: string }) {
  const query = useOpeningTotals({ month, onlyMissing: true });
  if (query.data === null) return null;
  return (
    <HrSection title="Opening totals">
      <HrText tone="muted">{TOTALS_WORDS.card}</HrText>
      {query.data ? <HrText tone="strong">{missingTotalsText(query.data)}</HrText> : query.isError ? <StaleNotice message="Could not load the opening totals." onRetry={() => void query.refetch()} /> : null}
      <HrRow title="Open the opening totals" to={openingPath({ month: month || undefined, onlyMissing: (query.data?.missing ?? 0) > 0 })} />
    </HrSection>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  // The same room as between the parts.
  part: { gap: spacing.md },
});
