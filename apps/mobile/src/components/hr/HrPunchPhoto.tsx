import { useRef, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { HrLocked, HrText } from '@/components/hr/HrParts';
import { HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { Button } from '@/components/ui';
import { openHrPunch } from '@/hooks/use-hr-day';
import { useScreenOpen } from '@/hooks/use-screen-open';
import { getApiErrorMessage } from '@/lib/api-error';
import type { OpenedPunch, Punch } from '@/lib/hr/attendance-types';
import { punchName } from '@/lib/hr/day-text';
import { colors, radius, spacing } from '@/theme';

/**
 * Opens the photo and the map point of one check-in, and beside a mark about the face the registered picture, only when
 * somebody presses the button: the server records each time. They live in this component alone and are gone when the window
 * closes: never on the phone's disk, and never asked for a second time by themselves.
 */
export function HrPunchPhoto({ punch, about, onRefused }: { punch: Punch; about: string; onRefused: (about: string, problem: string) => void }) {
  const [opened, setOpened] = useState<OpenedPunch | null>(null);
  const [loading, setLoading] = useState(false);
  // A second quick tap comes before `loading` is drawn, and would be recorded too.
  const isLoading = useRef(false);
  const screenOpen = useScreenOpen();
  const hasPhoto = punch.photo === 'HERE';
  const what = hasPhoto ? 'photo' : 'map point';

  async function view() {
    if (isLoading.current) return;
    isLoading.current = true;
    setLoading(true);
    try {
      const answer = await openHrPunch(punch.id);
      // It can take a while: a photo never opens over another page.
      if (screenOpen()) setOpened(answer);
    } catch (error) {
      onRefused(about, getApiErrorMessage(error, `Could not open the ${what}`));
    } finally {
      isLoading.current = false;
      setLoading(false);
    }
  }

  return (
    <>
      <Button label={hasPhoto ? 'View' : 'View the map point'} icon="eye-outline" variant="secondary" size="sm" fullWidth={false} loading={loading} accessibilityLabel={`View the ${what}: ${about}. Each time is recorded.`} onPress={() => void view()} />
      {opened ? (
        <HrSheet title={`${hasPhoto ? 'Photo' : 'Map point'} of the ${punchName(punch)}`} subtitle={about} onClose={() => setOpened(null)} footer={<Button label="Close" size="sm" onPress={() => setOpened(null)} />}>
          {opened.photo && opened.face ? <Picture title="Registered picture" photo={opened.face} about={`Registered picture: ${about}`} /> : null}
          {opened.photo ? <Picture title={opened.face ? `This ${punchName(punch)}` : undefined} photo={opened.photo} about={`Selfie: ${about}`} /> : null}
          {!opened.photo && hasPhoto ? <HrSheetText>There is no photo. Photos are deleted after 6 months.</HrSheetText> : null}
          {!opened.point && !hasPhoto ? <HrSheetText>There is no map point. Map points are deleted after 6 months.</HrSheetText> : null}
          {opened.point ? <HrSheetText>{`Map point: ${opened.point.latitude}, ${opened.point.longitude}. Exact to ${Math.round(opened.point.accuracy)} m.`}</HrSheetText> : null}
          <HrLocked>The server recorded that you opened this.</HrLocked>
        </HrSheet>
      ) : null}
    </>
  );
}

function Picture({ title, photo, about }: { title?: string; photo: string; about: string }) {
  return (
    <View style={styles.picture}>
      {title ? <HrText tone="strong">{title}</HrText> : null}
      <Image source={{ uri: `data:image/jpeg;base64,${photo}` }} style={styles.image} resizeMode="contain" accessibilityLabel={about} />
    </View>
  );
}

const styles = StyleSheet.create({
  picture: { gap: spacing.xs },
  image: { width: '100%', height: 340, borderRadius: radius.md, backgroundColor: colors.borderLight },
});
