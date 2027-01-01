import { Modal, type ModalProps } from 'react-native';
import { lockShowing } from '@/lib/auth/app-lock-rules';
import { useLockStore } from '@/store/lockStore';

/**
 * The Modal every sheet, picker and scanner of the app uses: it is put away while the app lock is
 * showing, and comes back after unlocking. What a sheet keeps in its own component stays.
 */
export function AppModal({ visible = true, ...rest }: ModalProps) {
  const locked = useLockStore(lockShowing);
  return <Modal {...rest} visible={visible && !locked} />;
}
