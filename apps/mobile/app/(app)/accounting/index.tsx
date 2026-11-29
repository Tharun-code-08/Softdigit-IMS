import { ScrollView, StyleSheet } from 'react-native';
import { router } from 'expo-router';
import { AppBar } from '@/components/AppBar';
import { ListGroup } from '@/components/ListGroup';
import { IconCircle, ListRow, Screen } from '@/components/ui';
import { useLinkFilter } from '@/hooks/use-apps';
import { phoneApp } from '@/lib/apps/manifest';
import { spacing } from '@/theme';

/** Accounting home. */
export default function AccountingHome() {
  const visible = useLinkFilter();
  const sections = phoneApp('accounting').sections.filter((s) => s.id !== 'workspace');
  return (
    <Screen style={styles.screen}>
      <AppBar title="Accounting" app="accounting" />
      <ScrollView contentContainerStyle={styles.content}>
        {sections.map((section) => {
          const links = section.links.filter(visible);
          return links.length ? (
            <ListGroup key={section.id} title={section.title}>
              {links.map((link) => (
                <ListRow key={link.id} left={<IconCircle name={link.icon} tone="default" size={40} />} title={link.label} subtitle={link.description} onPress={() => router.push(link.route)} />
              ))}
            </ListGroup>
          ) : null;
        })}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({ screen: { padding: 0 }, content: { padding: spacing.base } });
