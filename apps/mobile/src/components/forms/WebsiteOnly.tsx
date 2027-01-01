import { Linking } from 'react-native';
import { getWebOrigin } from '@/api/client';
import { Button, EmptyState, Screen } from '@/components/ui';

/** In place of a form that the phone has no input for. `path`: where it is on the website. */
export function WebsiteOnly({ message, path }: { message: string; path: string }) {
  return (
    <Screen>
      <EmptyState icon="desktop-outline" message={message} />
      <Button label="Open the website" icon="open-outline" variant="secondary" onPress={() => void Linking.openURL(`${getWebOrigin()}${path}`).catch(() => undefined)} />
    </Screen>
  );
}
