import { useRef, type ReactNode } from 'react';
import type { Href } from 'expo-router';
import { confirmAction } from '@/components/ConfirmSheet';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { EditFooter } from '@/components/kit/EditFooter';
import { TextField } from '@/components/kit/Fields';
import { FormPage } from '@/components/kit/FormPage';
import { Muted, Screen } from '@/components/ui';
import { BUSINESS_NAMES, readBusinessDetails, useBusinessDetails, useSaveBusinessDetails, type BusinessDetails } from '@/hooks/use-business-details';
import { useEditForm } from '@/hooks/use-edit-form';
import { BUSINESS_ALIKE, BUSINESS_LABELS, businessProblems, businessRequests, businessStart, type BusinessForm } from '@/lib/business-details';
import { describeError, NotSentError } from '@/lib/errors';
import { bothChangedText, type Opened } from '@/lib/kit/edit-rules';

type Props = {
  submitLabel: string;
  /** Above the fields. */
  top?: ReactNode;
  /** Below the button that saves. */
  below?: ReactNode;
  /** The page to go back to after the save, when it was not opened from there. */
  route?: Href;
  /** After the save, and when there was nothing to save. */
  onSaved?: () => void;
};

/** The page with the name, GSTIN and address of the business, which are saved to the company, one of its shops and the person's name. */
export function BusinessDetailsForm(props: Props) {
  const query = useBusinessDetails();
  if (query.data) return <DetailsForm details={query.data} {...props} />;
  return (
    <Screen>
      {props.top}
      {/* An empty form would read as "nothing is set", and saving it would lose what is. */}
      {query.isError ? <ErrorState message={`Could not load your business details. ${describeError(query.error).message}`} onRetry={() => void query.refetch()} /> : <DetailSkeleton />}
      {props.below}
    </Screen>
  );
}

const openedOf = ({ records }: BusinessDetails): Opened<BusinessForm> => ({ version: JSON.stringify(records), values: businessStart(records) });

function DetailsForm({ details, submitLabel, top, below, route, onSaved }: { details: BusinessDetails } & Props) {
  const { companyId, shopId, branch } = details;
  const saveDetails = useSaveBusinessDetails();
  /** As they were read last. */
  const latest = useRef(details);
  /** The address that was typed and sent last. After a save that broke off the shop can have it and the company not yet: it no longer counts as typed then. */
  const sentAddress = useRef<string | null>(null);
  const form = useEditForm<BusinessForm>({
    form: `business-details:${shopId ?? companyId}`,
    opened: openedOf(details),
    read: async () => {
      const now = await readBusinessDetails(companyId, shopId ?? '');
      // Else what was typed for one shop would be saved to another.
      if (now.shopId !== shopId) throw new NotSentError('Your shops have changed meanwhile. Go back and open this page again.');
      latest.current = now;
      return openedOf(now);
    },
    send: ({ typed, values, opened }) => {
      // A space more or less is no other address.
      if (typed.address !== undefined && !BUSINESS_ALIKE.address(typed.address, opened.values.address)) sentAddress.current = values.address;
      const isAddressTyped = sentAddress.current !== null && BUSINESS_ALIKE.address(values.address, sentAddress.current);
      return saveDetails(latest.current, businessRequests(values, latest.current.records, isAddressTyped));
    },
    // The server does not compare versions of these records.
    askFirst: (clashes) => confirmAction({ title: 'Save over it?', message: `Somebody changed these details while you were typing.${bothChangedText(clashes, BUSINESS_LABELS)}`, confirmLabel: 'Save my changes', cancelLabel: 'Back' }),
    what: 'business',
    saved: 'Saved',
    onSaved: (isHere) => (isHere ? onSaved?.() : undefined),
    route,
    labels: BUSINESS_LABELS,
    names: BUSINESS_NAMES,
    stands: BUSINESS_ALIKE,
  });

  function save() {
    const wrong = businessProblems(form.values, form.opened.values);
    if (!form.isChanged && Object.keys(wrong).length === 0) return onSaved?.();
    void form.submit(wrong);
  }

  const label = (words: string) => (branch ? `${words}: ${branch}` : words);
  return (
    <FormPage
      form={form}
      foot={
        <>
          <EditFooter {...form.foot} isReady={form.isReady && (form.isChanged || onSaved !== undefined)} label={submitLabel} onSave={save} />
          {below}
        </>
      }
    >
      {top}
      <TextField label="Your name" {...form.field('yourName')} autoCapitalize="words" />
      <TextField label="Business name" {...form.field('businessName')} />
      {shopId ? <TextField label={label('GSTIN (if registered)')} {...form.field('gstin')} autoCapitalize="characters" autoCorrect={false} maxLength={20} /> : null}
      <TextField label={label('Address')} {...form.field('address')} multiline />
      <Muted>{branch ? 'These are printed on your bills. Your other shops are changed on the website.' : 'These are printed on your bills.'}</Muted>
    </FormPage>
  );
}
