import { Stack } from 'expo-router';
import { sectionRootOptions } from '@/components/HeaderButtons';
import { colors } from '@/theme';

/** `index`: the list. `new`: the form for a new one. `id`: the page of one. Any other page goes by the name of its file. */
type Titles = { index: string; new?: string; id?: string; [page: string]: string | undefined };

/**
 * The layout of a section, from the titles of its pages:
 *
 *   export const unstable_settings = { initialRouteName: 'index' };
 *   export default sectionLayout({ index: 'Sales orders', new: 'New sales order', id: 'Sales order' });
 */
export function sectionLayout(titles: Titles) {
  const pages = Object.entries(titles).flatMap(([page, title]) => (title === undefined ? [] : [{ name: page === 'id' ? '[id]' : page, title }]));
  return function SectionLayout() {
    return (
      <Stack screenOptions={{ headerStyle: { backgroundColor: colors.card }, headerTintColor: colors.text }}>
        {pages.map(({ name, title }) => <Stack.Screen key={name} name={name} options={name === 'index' ? { ...sectionRootOptions, title } : { title }} />)}
      </Stack>
    );
  };
}
