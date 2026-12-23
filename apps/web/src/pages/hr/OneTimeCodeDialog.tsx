import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { OneTimeCode } from '@/hooks/use-staff-logins';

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
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent onEscapeKeyDown={(event) => event.preventDefault()} onInteractOutside={(event) => event.preventDefault()}>
        <DialogHeader>
          <DialogTitle>One-time code for {name}</DialogTitle>
          <DialogDescription>
            In the app, the person enters {code.phone}, chooses the code from HR and types this code. Give it only to {name}: whoever has it can sign in as them.
          </DialogDescription>
        </DialogHeader>
        {left > 0 ? (
          <div className="space-y-1 text-center">
            <p className="font-mono text-4xl font-semibold tracking-[0.3em]" data-testid="one-time-code">{code.code}</p>
            <p className="text-sm text-muted-foreground">Works once, for {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')} more minutes, with five tries.</p>
          </div>
        ) : <p role="alert" className="text-center text-sm">This code has ended. Close this window and show a new one.</p>}
        <DialogFooter><Button onClick={onClose}>Done</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
