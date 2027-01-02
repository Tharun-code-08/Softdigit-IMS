import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { confirmAction } from '@/components/ConfirmSheet';
import { EditFooter } from '@/components/kit/EditFooter';
import { FormSheet } from '@/components/kit/FormSheet';
import { OtherSignIn } from '@/components/people/OtherSignIn';
import { PlaceFields } from '@/components/people/PlaceFields';
import { Button } from '@/components/ui';
import { useEditForm } from '@/hooks/use-edit-form';
import { patchPlace, readPerson, useLookingAtPeople, useRefreshPeople } from '@/hooks/use-people';
import { useShopScope } from '@/hooks/use-shop-scope';
import type { Opened } from '@/lib/kit/edit-rules';
import { rereadRecord } from '@/lib/kit/reread';
import { homeShops, meanwhilePlace, PLACE_LABELS, placeOf, placeQuestion, roleChoices, rolesToGive, signInRefusal, type Person, type PersonView, type PlaceForm } from '@/lib/people';
import { peopleKeys } from '@/lib/query-keys';
import { spacing } from '@/theme';

const openedPlace = (person: Person): Opened<PlaceForm> => ({ version: person.version, values: placeOf(person) });
const TITLES = { 'role-or-shop': 'Change role or shop', role: 'Change role', shop: 'Change home shop' } as const;

/**
 * Another role or home shop for somebody. The server does not compare versions here, so the person is read before anything is sent. Their name,
 * email and password are changed on the website: a login can belong to several companies.
 */
export function ChangePersonSheet({ person, onClose }: { person: PersonView; onClose: () => void }) {
  const queryClient = useQueryClient();
  const refreshPeople = useRefreshPeople();
  const { shops } = useShopScope();
  const { me, roles } = useLookingAtPeople();
  const { id, name } = person;
  // As it was when the window opened: a field does not go away with what is typed in it.
  const [change] = useState(person.change);
  const places = homeShops(shops, person);

  const form = useEditForm<PlaceForm>({
    form: `person-edit:${id}`,
    keepsDraft: false,
    opened: openedPlace(person),
    read: async () => {
      const now = await rereadRecord(queryClient, peopleKeys.person(id), () => readPerson(id));
      if (!now) throw new Error(`${name} is no longer in your company.`);
      return openedPlace(now);
    },
    askFirst: (clashes, now) => confirmAction({ title: 'Changed meanwhile', message: meanwhilePlace(clashes, now, places), confirmLabel: 'Save mine' }),
    send: ({ typed }) => patchPlace(id, typed),
    what: 'person',
    saved: `${name} changed`,
    onSaved: () => {
      for (const queryKey of [peopleKeys.person(id), peopleKeys.shops(id)]) void queryClient.invalidateQueries({ queryKey });
      refreshPeople();
      onClose();
    },
    labels: PLACE_LABELS,
    names: { roleId: 'role' },
  });

  async function save() {
    const question = placeQuestion(name, form.typed, roles);
    if (question && !(await confirmAction(question))) return;
    await form.submit();
  }

  const refused = signInRefusal(form.foot.refusal);
  return (
    <FormSheet
      title={TITLES[change ?? 'role-or-shop']}
      subtitle={name}
      form={form}
      onClose={onClose}
      foot={
        <View style={styles.foot}>
          {refused ? <OtherSignIn refused={refused} /> : <EditFooter {...form.foot} label="Save changes" onSave={() => void save()} />}
          <Button label="Back" variant="ghost" onPress={() => void form.close(onClose)} disabled={form.sending} />
        </View>
      }
    >
      <PlaceFields
        role={change === 'shop' ? null : form.field('role')}
        choices={roleChoices(rolesToGive(roles, me.role), person.role)}
        shop={change === 'role' ? null : form.field('shopId')}
        shops={places}
        roleNow={form.values.role}
      />
    </FormSheet>
  );
}

const styles = StyleSheet.create({ foot: { gap: spacing.xs } });
