import { useStaffPhoneAction, type StaffPhone, type StaffPhoneAction } from '@/hooks/use-staff-logins';
import { showActionError, showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatRegionalDateTime } from '@/lib/format-money';
import { Confirm } from '../ui/dialogs';

/** For the middle of a sentence. An app that does not tell its phone's name leaves it empty. */
export const called = (phone: Pick<StaffPhone, 'name'>) => (phone.name ? `“${phone.name}”` : 'the phone without a name');

const ACTIONS: Record<StaffPhoneAction, { label: string; busy: string; done: string }> = {
  approve: { label: 'Approve', busy: 'Approving', done: 'Phone approved' },
  'sign-out': { label: 'Sign out', busy: 'Signing out', done: 'Phone signed out' },
};

type PhoneConfirmProps = {
  employeeId: string;
  /** Of the person. */
  name: string;
  step: StaffPhoneAction;
  phone: Pick<StaffPhone, 'id' | 'name' | 'firstSeenAt'>;
  /** The one in use until now, which a yes signs out. */
  oldPhone?: Pick<StaffPhone, 'name'> | null;
  onClose: () => void;
};

/** Asks once before a phone is approved or signed out. */
export function PhoneConfirm({ employeeId, name, step, phone, oldPhone, onClose }: PhoneConfirmProps) {
  const action = useStaffPhoneAction(employeeId);
  const words = ACTIONS[step];

  async function onConfirm() {
    try {
      await action.mutateAsync({ phoneId: phone.id, step });
      showActionSuccess({ message: words.done });
      onClose();
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'That did not go through') });
    }
  }

  return (
    <Confirm
      title={`${words.label} ${called(phone)}?`}
      // Two phones of one model have the same name: the day tells them apart.
      subtitle={`${name} · first used ${formatRegionalDateTime(phone.firstSeenAt)}`}
      confirmLabel={words.label}
      busyLabel={words.busy}
      cancelLabel="Go back"
      danger={step === 'sign-out'}
      busy={action.isPending}
      onClose={onClose}
      onConfirm={() => void onConfirm()}
    >
      <p className="hr-body">
        {step === 'approve'
          ? `This becomes the phone of ${name}.${oldPhone ? ` The old phone, ${called(oldPhone)}, is signed out of the HR app in your company.` : ''}`
          : 'Only this phone is signed out of the HR app in your company. Other phones and the website stay signed in. If somebody signs in on it again, it waits for approval.'}
      </p>
    </Confirm>
  );
}
