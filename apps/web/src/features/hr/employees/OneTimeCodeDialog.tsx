import { useEffect, useState } from 'react';
import type { OneTimeCode } from '@/hooks/use-staff-logins';
import { Banner, Button } from '../ui/basics';
import { Modal } from '../ui/dialogs';

/**
 * HR's one-time code, shown once with the time it has left, counted from its arrival: the computer's clock may be wrong.
 * Only the buttons close the window, so a stray click does not lose the code.
 */
export function OneTimeCodeDialog({ code, name, onClose }: { code: OneTimeCode; name: string; onClose: () => void }) {
  const [left, setLeft] = useState(code.validForSeconds);
  useEffect(() => {
    const arrived = performance.now();
    const timer = window.setInterval(() => setLeft(Math.max(0, code.validForSeconds - Math.floor((performance.now() - arrived) / 1000))), 1000);
    return () => window.clearInterval(timer);
  }, [code.validForSeconds]);

  return (
    <Modal title={`One-time code for ${name}`} subtitle={`For the number ${code.phone}`} onlyButtonsClose onClose={onClose} footer={<Button onClick={onClose}>Done</Button>}>
      <p className="hr-body">In the app, the person enters {code.phone}, chooses the code from HR and {code.qrCodeDataUrl ? 'scans or types' : 'types'} this code. Give it only to {name}: whoever has it can sign in as them.</p>
      {left > 0 ? (
        <div className="space-y-1 text-center">
          {code.qrCodeDataUrl && <img src={code.qrCodeDataUrl} alt="QR code to scan with the phone app" width={200} height={200} className="mx-auto rounded-lg" />}
          <p className="font-mono text-4xl font-semibold tracking-[0.3em]" data-testid="one-time-code">{code.code}</p>
          <p className="hr-foot text-hr-muted">Works once, for {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')} more minutes, with five tries.</p>
        </div>
      ) : <Banner tone="danger" title="This code has ended" message="Close this window and show a new one." />}
    </Modal>
  );
}
