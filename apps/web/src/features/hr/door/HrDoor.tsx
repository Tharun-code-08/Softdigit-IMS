import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'react-router-dom';
import { giveUpCodeSteps, giveUpLoading, useHrClosed, useHrDoor } from '@/lib/hr-door';
import { Modal } from '../ui/dialogs';
import { CodeForm } from './CodeForm';
import { forgetHrData, reloadHrData } from './hr-access';
import { LockScreen } from './LockScreen';
import { forgetTyping, hasTyped, noteTyping } from './typing';
import { useDoorWatch } from './use-door-watch';

const isWindowOpen = () => document.querySelector('.hr-root[role="dialog"]:not([data-hr-door])') !== null;

/**
 * The page, and in front of it the lock or the question for a code. The page is there from the start: it waits for
 * nothing where the door does not apply, and where it does the server refuses its requests until the code is typed.
 */
export function HrDoor({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const { pathname } = useLocation();
  const closed = useHrClosed();
  const needsCode = useHrDoor((s) => s.needsCode);
  const isClosed = closed !== null;
  /** `kept`: out of sight behind the lock, because something in it would be lost. */
  const [page, setPage] = useState<'shown' | 'kept' | 'gone'>('shown');
  const wasClosed = useRef(false);
  useDoorWatch();
  useEffect(forgetTyping, [pathname]);

  useLayoutEffect(() => {
    if (!isClosed) setPage('shown');
    else setPage(hasTyped() || useHrDoor.getState().stepWaits || isWindowOpen() ? 'kept' : 'gone');
  }, [isClosed]);
  useEffect(() => {
    if (page === 'shown') {
      if (wasClosed.current) reloadHrData(queryClient);
      wasClosed.current = false;
      return;
    }
    wasClosed.current = true;
    if (page === 'gone') giveUpLoading();
    // A page that is kept still needs its own data: without it the form would close, and what was typed with it.
    forgetHrData(queryClient, { keepPage: page === 'kept' });
  }, [page, queryClient]);

  return (
    <>
      {/* Windows of the page are elsewhere in the document, but typing in them arrives here too. */}
      <div className="contents" onChangeCapture={({ target }) => noteTyping(target as Element)}>{page !== 'gone' && children}</div>
      {closed && <LockScreen state={closed} />}
      {needsCode && !closed && (
        <Modal title="Type your code" subtitle="This step needs a new code. After it, the step goes on by itself." onClose={giveUpCodeSteps}>
          <CodeForm submitLabel="Go on" onCancel={giveUpCodeSteps} />
        </Modal>
      )}
    </>
  );
}
