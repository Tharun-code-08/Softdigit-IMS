import { StyleSheet, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { TextField } from '@/components/kit/Fields';
import { FormSheet } from '@/components/kit/FormSheet';
import { SaveFooter } from '@/components/SaveFooter';
import { Button } from '@/components/ui';
import { postCategory } from '@/hooks/use-catalogue';
import { useCreateForm } from '@/hooks/use-create-form';
import type { Category } from '@/lib/categories';
import { useIsOnline } from '@/lib/network';
import { isHsn } from '@/lib/product-form';
import { catalogueKeys } from '@/lib/query-keys';
import { spacing } from '@/theme';

type CategoryForm = { name: string; hsnCode: string };
type CategoryBody = { name: string; defaultHsnCode?: string };

/** "New category" from inside the form of a product. One that is there already under this name is taken. */
export function QuickCategory({ onAdded, onClose }: { onAdded: (category: Category) => void; onClose: () => void }) {
  const queryClient = useQueryClient();
  const isOnline = useIsOnline();
  const form = useCreateForm<CategoryForm, CategoryBody, Category>({
    form: 'category-quick',
    keepsDraft: false,
    start: () => ({ name: '', hsnCode: '' }),
    // The server takes no key for it. Sending it again gives back the one that the first time made.
    send: (body) => postCategory(body),
    what: 'category',
    saved: (category) => (category ? `Category ${category.name} added` : 'Category added'),
    onSaved: async (_id, category) => {
      await queryClient.invalidateQueries({ queryKey: catalogueKeys.categories });
      if (category) onAdded(category);
      onClose();
    },
    names: { defaultHsnCode: 'hsnCode' },
  });
  const name = form.values.name.trim();
  const hsnCode = form.values.hsnCode.trim();

  const save = () => form.submit({ name, ...(hsnCode ? { defaultHsnCode: hsnCode } : {}) }, {
    ...(name ? {} : { name: 'Enter a name for the category' }),
    ...(hsnCode && !isHsn(hsnCode) ? { hsnCode: 'HSN code must be 4, 6, or 8 digits' } : {}),
  });

  return (
    <FormSheet
      title="New category"
      form={form}
      onClose={onClose}
      foot={
        <View style={styles.foot}>
          <SaveFooter {...form.foot} label="Add category" onSave={() => void save()} reason={isOnline ? null : 'You’re offline. This works only while connected.'} />
          <Button label="Cancel" variant="ghost" onPress={() => void form.close(onClose)} disabled={form.sending} />
        </View>
      }
    >
      <TextField label="Category name *" {...form.field('name')} placeholder="Stationery" maxLength={80} autoCapitalize="sentences" />
      <TextField label="Default HSN code (optional)" {...form.field('hsnCode')} keyboardType="number-pad" maxLength={8} placeholder="4, 6 or 8 digits" hint="It is offered for each new product of this category." />
    </FormSheet>
  );
}

const styles = StyleSheet.create({ foot: { gap: spacing.xs } });
