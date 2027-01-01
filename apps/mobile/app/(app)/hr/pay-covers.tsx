import { StyleSheet } from 'react-native';
import { HrCovers } from '@/components/hr/HrCovers';
import { HrNewPayroll } from '@/components/hr/HrPayrollGate';
import { Screen } from '@/components/ui';

/** PF, ESI and professional tax of everybody. `month`: the one that it is about before the start. `show=open`: only who waits for a decision. */
export default function HrPayCoversScreen() {
  return (
    <Screen style={styles.screen}>
      <HrNewPayroll page="covers">{(setup) => <HrCovers setup={setup} />}</HrNewPayroll>
    </Screen>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });
