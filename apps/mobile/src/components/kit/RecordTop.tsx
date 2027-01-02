import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Stack } from 'expo-router';
import { AskAiDot } from '@/components/AskAiButton';
import { IconButton } from '@/components/ui';
import { useAskAi } from '@/hooks/use-ask-ai';
import { useServerCan } from '@/hooks/use-server-can';
import { askedAbout, type AskedAbout } from '@/lib/ask-ai';
import { ASK_WORDS } from '@/lib/assistant-words';
import { openAskAi } from '@/lib/open-ask-ai';

/**
 * The bar on top of the page of one record: what the page has there itself, and beside it Ask AI about this record. Left out, or null while
 * the record is not there: nothing stays of the one before. `RecordPage` draws it, and the pages of a stock count, which are lists.
 */
export function RecordTop({ record, children }: { record?: AskedAbout | null; children?: ReactNode }) {
  const { isOffered, hasNews } = useAskAi();
  const asks = isOffered && record ? record : null;
  // It promises no more than the chat does: not every record can be opened there.
  const about = askedAbout(asks, useServerCan('ask-about-records'));
  const label = about ? ASK_WORDS.about(about.what) : ASK_WORDS.label;
  return (
    <Stack.Screen
      options={{
        headerRight: asks || children
          ? () => (
            <View style={styles.row}>
              {children}
              {asks ? (
                <View>
                  <IconButton icon="sparkles-outline" variant="plain" accessibilityLabel={hasNews ? `${label}, ${ASK_WORDS.hasNews}` : label} onPress={() => openAskAi({ about: asks })} />
                  {hasNews ? <AskAiDot /> : null}
                </View>
              ) : null}
            </View>
          )
          : undefined,
      }}
    />
  );
}

const styles = StyleSheet.create({ row: { flexDirection: 'row', alignItems: 'center', gap: 8 } });
