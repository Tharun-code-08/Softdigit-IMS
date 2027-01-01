import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { usePhoneOff } from '@/hooks/use-phone-switches';
import { getApiErrorMessage } from '@/lib/api-error';
import { openLabel, recordPdf, recordRoute, recordTitle, type TaskRecord } from '@/lib/assistant-draft';
import { CARD_WORDS } from '@/lib/assistant-words';
import { downloadAndSharePdf } from '@/lib/pdf-download';
import { gateFor } from '@/lib/route-gates';
import { colors, spacing, typography } from '@/theme';

/** The record an approved draft made: its name, a way to open it (only where this person may) and its PDF. */
export function DraftDone({ record }: { record: TaskRecord }) {
  const config = useMobileConfig({ passive: true }).data;
  const phoneOff = usePhoneOff();
  const [sharing, setSharing] = useState(false);
  const route = recordRoute(record);
  const open = route && gateFor(route, { config, phoneOff, loading: false, refused: false }).kind === 'open' ? route : null;
  const pdf = recordPdf(record);

  async function share() {
    if (!pdf) return;
    setSharing(true);
    try {
      await downloadAndSharePdf(pdf.url, pdf.filename);
    } catch (err) {
      showToast(getApiErrorMessage(err, CARD_WORDS.shareFailed), 'error', 4000);
    } finally {
      setSharing(false);
    }
  }

  return (
    <View style={styles.box}>
      <Text style={styles.title}>{`${CARD_WORDS.done} · ${recordTitle(record)}`}</Text>
      {open || pdf ? (
        <View style={styles.buttons}>
          {open ? <Button label={openLabel(record)} size="sm" fullWidth={false} onPress={() => router.push(open as Href)} /> : null}
          {pdf ? <Button label={CARD_WORDS.share} size="sm" variant="secondary" icon="share-outline" fullWidth={false} onPress={() => void share()} loading={sharing} /> : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: spacing.sm, marginTop: spacing.xs },
  title: { color: colors.text, fontSize: typography.size.sm, fontWeight: typography.weight.semibold },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
});
