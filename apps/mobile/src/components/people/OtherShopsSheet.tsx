import { StyleSheet, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { confirmAction } from '@/components/ConfirmSheet';
import { EditFooter } from '@/components/kit/EditFooter';
import { YesNoField } from '@/components/kit/Fields';
import { FormSheet } from '@/components/kit/FormSheet';
import { Item } from '@/components/kit/Parts';
import { SheetText } from '@/components/kit/Sheet';
import { SelectField } from '@/components/SelectField';
import { Button } from '@/components/ui';
import { useEditForm } from '@/hooks/use-edit-form';
import { putOtherShops, readOtherShops } from '@/hooks/use-people';
import { useShopScope } from '@/hooks/use-shop-scope';
import type { Opened } from '@/lib/kit/edit-rules';
import { rereadRecord } from '@/lib/kit/reread';
import { choicesThere, grantsOf, joinedGrants, shopsToTick, withGrant, type Grants, type OtherShop, type PersonView } from '@/lib/people';
import { peopleKeys } from '@/lib/query-keys';
import { spacing } from '@/theme';

type ShopsForm = { grants: Grants };
/** The server says no time of the last change, so the shops themselves say which version it is. */
const openedShops = (shops: readonly OtherShop[]): Opened<ShopsForm> => {
  const grants = grantsOf(shops);
  return { version: JSON.stringify(grants), values: { grants } };
};
const JOINS = { grants: joinedGrants };

/** The shops somebody works in beside their home shop, each with a role that can only limit what their own allows. */
export function OtherShopsSheet({ person, now, onClose }: { person: PersonView; now: readonly OtherShop[]; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { shops } = useShopScope();
  const { id, name, shopId: homeShopId } = person;

  const form = useEditForm<ShopsForm>({
    form: `person-shops:${id}`,
    keepsDraft: false,
    opened: openedShops(now),
    read: async () => {
      const shopsNow = await rereadRecord(queryClient, peopleKeys.shops(id), () => readOtherShops(id));
      if (!shopsNow) throw new Error(`${name} is no longer in your company.`);
      return openedShops(shopsNow);
    },
    askFirst: () => confirmAction({ title: 'Changed meanwhile', message: 'Somebody else has changed the same shops meanwhile. Save yours over it?', confirmLabel: 'Save mine' }),
    send: ({ values }) => putOtherShops(id, values.grants),
    what: 'person',
    saved: `Shops of ${name} saved`,
    onSaved: () => {
      void queryClient.invalidateQueries({ queryKey: peopleKeys.shops(id) });
      onClose();
    },
    labels: { grants: 'Other shops' },
    joins: JOINS,
  });
  const { value: grants, onChange, disabled } = form.field('grants');
  const began = form.opened.values.grants;

  return (
    <FormSheet
      title="Other shops"
      subtitle={name}
      form={form}
      onClose={onClose}
      foot={
        <View style={styles.foot}>
          <EditFooter {...form.foot} label="Save shops" onSave={() => void form.submit()} />
          <Button label="Back" variant="ghost" onPress={() => void form.close(onClose)} disabled={form.sending} />
        </View>
      }
    >
      <SheetText>They always work in their home shop. Choose the other shops they may work in. A role there can only limit what their own role allows.</SheetText>
      {shopsToTick(shops, now, homeShopId).map(({ id: shopId, shopName }, index) => {
        const role: string | undefined = grants[shopId];
        return (
          <Item key={shopId} first={index === 0}>
            <YesNoField label={shopName} value={role !== undefined} onChange={(isOn) => onChange(withGrant(grants, shopId, isOn ? (began[shopId] ?? '') : null))} disabled={disabled} />
            {role === undefined ? null : (
              <SelectField label={`Role in ${shopName}`} value={role} options={choicesThere(began[shopId])} onChange={(next) => onChange(withGrant(grants, shopId, next))} disabled={disabled} />
            )}
          </Item>
        );
      })}
    </FormSheet>
  );
}

const styles = StyleSheet.create({ foot: { gap: spacing.xs } });
