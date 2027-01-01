import { Modal, type ModalProps } from 'react-native';
import { lockShowing } from '@/lib/auth/app-lock-rules';
import { useStepUpRequest } from '@/lib/auth/step-up';
import { useLockStore } from '@/store/lockStore';

/**
 * The Modal every sheet, picker and scanner of the app uses: it is put away while the app lock is
 * showing, and comes back after unlocking. What a sheet keeps in its own component stays. The same while "Confirm it's you"
 * is open: that one is a page, which would lie under the sheet whose button asked for it.
 */
export function AppModal({ visible = true, ...rest }: ModalProps) {
  const locked = useLockStore(lockShowing);
  const confirming = useStepUpRequest((s) => s.waiting !== null);
  return <Modal {...rest} visible={visible && !locked && !confirming} />;
}
