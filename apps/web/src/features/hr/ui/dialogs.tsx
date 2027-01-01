import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import * as Menu from '@radix-ui/react-dropdown-menu';
import { cn } from '@/lib/cn';
import { Button, IconButton } from './basics';
import { HrIcon, type HrIconName } from './icons';

type PanelProps = {
  title: string;
  subtitle?: string;
  onClose: () => void;
  /** While the server works the panel stays, and cannot be closed by accident. */
  busy?: boolean;
  /** Neither a click outside nor Escape closes it: for something that is shown only once. */
  onlyButtonsClose?: boolean;
  footer?: ReactNode;
  /** Makes the panel a form, so Enter in a field saves. */
  onSubmit?: () => void;
  children: ReactNode;
};

type FrameProps = PanelProps & { className: string; body: string; drawer?: boolean; plain?: boolean };

/** For a button that goes with what it changes: its window, or the button itself, gives the keyboard back to the card. */
export const focusCard = (button: HTMLElement) => button.closest('section')?.focus();

/** What has the focus. An entry of a menu is gone when the window closes, so for it the button of its menu. */
function focusedNow() {
  const menu = document.activeElement?.closest('[role="menu"]');
  return menu ? document.getElementById(menu.getAttribute('aria-labelledby') ?? '') : document.activeElement;
}

/**
 * After a save that was refused, the first field with a problem gets the focus: in a long window its message can lie
 * outside the part on screen. A message without a field is only brought into view.
 */
function useShowProblem(busy: boolean | undefined) {
  const form = useRef<HTMLFormElement>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (!asked.current || busy) return;
    const field = form.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    const problem = field ?? form.current?.querySelector<HTMLElement>('[role="alert"]');
    if (!problem) return;
    asked.current = false;
    field?.focus({ preventScroll: true });
    problem.scrollIntoView?.({ block: 'center' });
  });
  return { form, ask: () => { asked.current = true; }, forget: () => { asked.current = false; } };
}

function Panel({ title, subtitle, onClose, busy, onlyButtonsClose, footer, onSubmit, children, className, body, drawer, plain }: FrameProps) {
  /** What had the focus before. It gets it back, so the keyboard goes on from there. */
  const [opener] = useState(focusedNow);
  const inner = (
    <>
      <div className={cn('flex items-start justify-between gap-4', plain ? 'absolute right-4 top-4' : 'border-b border-hr-line px-6 py-4')}>
        <div className={plain ? 'sr-only' : 'min-w-0'}>
          <Dialog.Title className="hr-title-3">{title}</Dialog.Title>
          <Dialog.Description className={cn('hr-foot mt-0.5 text-hr-muted', !subtitle && 'sr-only')}>{subtitle ?? title}</Dialog.Description>
        </div>
        <Dialog.Close asChild><IconButton icon="close" label="Close" disabled={busy} /></Dialog.Close>
      </div>
      <div className={cn('min-h-0 overflow-y-auto', body)}>{children}</div>
      {footer && <div className="flex flex-wrap justify-end gap-3 border-t border-hr-line px-6 py-4">{footer}</div>}
    </>
  );
  const layout = cn('flex min-h-0 flex-col', drawer ? 'h-full' : 'max-h-[calc(100dvh-48px)]');
  const { form, ask, forget } = useShowProblem(busy);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    ask();
    onSubmit?.();
  };
  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[60] bg-hr-scrim/40 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <Dialog.Content
          onCloseAutoFocus={(event) => { event.preventDefault(); if (opener instanceof HTMLElement) opener.focus(); }}
          onEscapeKeyDown={(event) => { if (onlyButtonsClose) event.preventDefault(); }}
          onInteractOutside={(event) => { if (onlyButtonsClose) event.preventDefault(); }}
          className={cn('hr-root fixed z-[60] bg-hr-surface outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0', className)}
        >
          {onSubmit ? <form ref={form} noValidate onSubmit={submit} onChange={forget} className={layout}>{inner}</form> : <div className={layout}>{inner}</div>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** `plain` leaves the title to the content (it is still read out) and keeps only the close button. */
export function Modal({ wide, plain, ...props }: PanelProps & { wide?: boolean; plain?: boolean }) {
  return (
    <Panel
      {...props}
      plain={plain}
      className={cn('left-1/2 top-1/2 max-w-[calc(100vw-32px)] -translate-x-1/2 -translate-y-1/2 rounded-hr-card shadow-2xl data-[state=open]:zoom-in-95', wide ? 'w-[620px]' : plain ? 'w-[480px]' : 'w-[560px]')}
      body="flex flex-col gap-4 p-6"
    />
  );
}

export function Drawer({ wide, ...props }: PanelProps & { wide?: boolean }) {
  return <Panel {...props} drawer className={cn('inset-y-0 right-0 max-w-full border-l border-hr-line data-[state=open]:slide-in-from-right-8', wide ? 'w-[620px]' : 'w-[520px]')} body="flex flex-col gap-4 p-6" />;
}

export function CancelButton({ busy, onClick, children = 'Cancel' }: { busy?: boolean; onClick: () => void; children?: ReactNode }) {
  return <Button look="secondary" disabled={busy} onClick={onClick}>{children}</Button>;
}

type ConfirmProps = Pick<PanelProps, 'title' | 'subtitle' | 'busy' | 'onClose'> & {
  confirmLabel: string;
  /** What the button says while the server works. */
  busyLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  /** False: something in the window has to be answered first. */
  isReady?: boolean;
  onConfirm: () => void;
  children?: ReactNode;
};

/** Asks once before a step that cannot be taken back with a click. */
export function Confirm({ confirmLabel, busyLabel, cancelLabel, danger, isReady = true, busy, onConfirm, children, ...panel }: ConfirmProps) {
  return (
    <Modal
      {...panel}
      busy={busy}
      footer={<><CancelButton busy={busy} onClick={panel.onClose}>{cancelLabel}</CancelButton><Button look={danger ? 'danger' : 'primary'} disabled={!isReady} busy={busy && busyLabel} onClick={onConfirm}>{confirmLabel}</Button></>}
    >
      {children}
    </Modal>
  );
}

/** Shown only after the server has answered. */
export function Success({ title, body, reference }: { title: string; body: string; reference?: string }) {
  return (
    <div role="status" className="flex flex-col items-center gap-3 px-2 py-6 text-center">
      <svg width={96} height={96} viewBox="0 0 96 96" fill="none" aria-hidden="true" className="overflow-visible text-hr-success">
        <circle cx={48} cy={48} r={34} stroke="currentColor" strokeWidth={3} className="hr-ring" />
        <circle cx={48} cy={48} r={34} pathLength={1} stroke="currentColor" strokeWidth={3} strokeLinecap="round" className="hr-draw fill-hr-success-bg" />
        <path d="M38 49l7 7 14-15" pathLength={1} stroke="currentColor" strokeWidth={3.4} strokeLinecap="round" strokeLinejoin="round" className="hr-draw [animation-delay:240ms]" />
      </svg>
      <p className="hr-title-1 mt-1">{title}</p>
      <p className="hr-body max-w-[480px] text-hr-muted">{body}</p>
      {reference && (
        <p className="flex items-center gap-2 rounded-hr-card bg-hr-subtle px-4 py-2.5">
          <span className="hr-foot text-hr-muted">Reference</span>
          <span className="hr-foot-strong">{reference}</span>
        </p>
      )}
    </div>
  );
}

export type MenuItem = { label: string; icon?: HrIconName; onSelect: () => void; danger?: boolean; checked?: boolean };

const MENU_ITEM = 'hr-sub flex cursor-pointer select-none items-center gap-2.5 rounded-hr-control px-3 py-2 outline-none data-[highlighted]:bg-hr-subtle';

export function ActionMenu({ trigger, label, items }: { trigger: ReactNode; label?: string; items: MenuItem[] }) {
  return (
    <Menu.Root>
      <Menu.Trigger asChild>{trigger}</Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="end" sideOffset={6} className="hr-root z-[70] min-w-[220px] rounded-hr-control border border-hr-line bg-hr-surface p-1.5 shadow-xl">
          {label && <Menu.Label className="hr-caption-strong px-3 py-1.5 text-hr-muted">{label}</Menu.Label>}
          {items.map((item) => item.checked === undefined ? (
            <Menu.Item key={item.label} onSelect={item.onSelect} className={cn(MENU_ITEM, item.danger && 'text-hr-danger')}>
              {item.icon && <HrIcon name={item.icon} size={18} />}{item.label}
            </Menu.Item>
          ) : (
            <Menu.CheckboxItem key={item.label} checked={item.checked} onSelect={(event) => { event.preventDefault(); item.onSelect(); }} className={MENU_ITEM}>
              <span className="inline-flex size-[18px]">{item.checked && <HrIcon name="check" size={18} className="text-hr-accent" />}</span>{item.label}
            </Menu.CheckboxItem>
          ))}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

export function RowMenu({ name, items }: { name: string; items: MenuItem[] }) {
  return <ActionMenu trigger={<IconButton icon="more" label={`Actions for ${name}`} />} items={items} />;
}
