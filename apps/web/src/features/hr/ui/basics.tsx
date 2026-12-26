import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Link, type LinkProps } from 'react-router-dom';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { HrIcon, type HrIconName } from './icons';
import { STATUS, type StatusName, type Tone } from './status';

type ButtonLook = 'primary' | 'secondary' | 'tertiary' | 'danger';
type ButtonSize = 'large' | 'small';

const LOOK: Record<ButtonLook, string> = {
  primary: 'bg-hr-accent text-white hover:bg-hr-accent-pressed',
  secondary: 'border border-hr-line-strong bg-hr-surface text-hr-ink hover:bg-hr-subtle',
  tertiary: 'text-hr-accent hover:bg-hr-accent-subtle',
  danger: 'border border-hr-danger-line bg-hr-surface text-hr-danger hover:bg-hr-danger-bg',
};
const SIZE: Record<ButtonSize, string> = {
  large: 'h-[50px] min-w-[168px] px-3 hr-headline',
  small: 'h-10 px-3.5 hr-sub-strong',
};
const OFF = 'cursor-not-allowed bg-hr-subtle text-hr-off';

function buttonClass(look: ButtonLook, size: ButtonSize, off = false) {
  return cn(
    'inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full transition-colors',
    SIZE[size],
    off ? OFF : LOOK[look],
  );
}

function Spinner() {
  return (
    <svg width={20} height={20} viewBox="0 0 20 20" fill="none" className="animate-spin" aria-hidden="true">
      <path d="M10 2a8 8 0 1 0 8 8" stroke="currentColor" strokeWidth={2} strokeLinecap="round" />
    </svg>
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  look?: ButtonLook;
  size?: ButtonSize;
  icon?: HrIconName;
  /** What the button says while the server works. The button keeps its colour and cannot be pressed again. */
  busy?: string | false;
};

export function Button({ look = 'primary', size = 'large', icon, busy, disabled, className, children, ...props }: ButtonProps) {
  return (
    <button
      type="button"
      {...props}
      disabled={disabled || Boolean(busy)}
      className={cn(buttonClass(look, size, disabled), busy && 'cursor-progress', className)}
    >
      {busy ? <Spinner /> : icon && <HrIcon name={icon} size={size === 'large' ? 20 : 16} />}
      {busy || children}
    </button>
  );
}

export function ButtonLink({ look = 'primary', size = 'large', icon, className, children, ...props }: LinkProps & Pick<ButtonProps, 'look' | 'size' | 'icon'>) {
  return (
    <Link {...props} className={cn(buttonClass(look, size), className)}>
      {icon && <HrIcon name={icon} size={size === 'large' ? 20 : 16} />}
      {children}
    </Link>
  );
}

const ICON_BUTTON = 'relative inline-flex size-11 shrink-0 items-center justify-center rounded-full transition-colors';

type IconButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { icon: HrIconName; label: string };

export function IconButton({ icon, label, className, disabled, ...props }: IconButtonProps) {
  return (
    <button
      type="button"
      {...props}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={cn(ICON_BUTTON, disabled ? 'cursor-not-allowed text-hr-off' : 'bg-hr-subtle text-hr-ink hover:bg-hr-pressed', className)}
    >
      <HrIcon name={icon} size={24} />
    </button>
  );
}

export function IconLink({ icon, label, dot, ...props }: LinkProps & { icon: HrIconName; label: string; dot?: boolean }) {
  return (
    <Link {...props} aria-label={label} title={label} className={cn(ICON_BUTTON, 'bg-hr-subtle text-hr-ink hover:bg-hr-pressed')}>
      <HrIcon name={icon} size={24} />
      {dot && <span className="absolute right-2 top-2 size-2 rounded-full bg-hr-danger" />}
    </Link>
  );
}

export function TextLink({ className, ...props }: LinkProps) {
  return <Link {...props} className={cn('hr-sub-strong rounded text-hr-accent hover:underline', className)} />;
}

const BADGE: Record<Tone, string> = {
  neutral: 'bg-hr-subtle text-hr-muted',
  accent: 'bg-hr-accent-subtle text-hr-accent',
  info: 'bg-hr-info-bg text-hr-info',
  success: 'bg-hr-success-bg text-hr-success',
  warning: 'bg-hr-warning-bg text-hr-warning',
  danger: 'bg-hr-danger-bg text-hr-danger',
};

/** A status is always an icon and a word; the colour only repeats it. */
export function Badge({ status }: { status: StatusName }) {
  const { label, icon, tone } = STATUS[status];
  return (
    <span className={cn('hr-caption-strong inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-full px-2', BADGE[tone])}>
      <HrIcon name={icon} size={14} />
      {label}
    </span>
  );
}

export function initials(name: string) {
  const words = name.trim().split(/\s+/);
  return ((words[0]?.[0] ?? '') + (words.length > 1 ? words[words.length - 1][0] : '')).toUpperCase();
}

export function Avatar({ name, size = 32 }: { name: string; size?: 32 | 40 }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full bg-hr-accent-subtle text-hr-accent',
        size === 40 ? 'hr-sub-strong size-10' : 'hr-caption-strong size-8',
      )}
    >
      {initials(name)}
    </span>
  );
}

export function Card({ className, ...props }: React.ComponentProps<'section'>) {
  return <section {...props} className={cn('overflow-hidden rounded-hr-card border border-hr-line bg-hr-surface', className)} />;
}

export function CardTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3.5">
      <h2 className="hr-headline">{children}</h2>
      {action}
    </div>
  );
}

type TileProps = { title: string; value: ReactNode; caption: string; icon: HrIconName; tone?: 'surface' | 'violet'; to?: string };

export function Tile({ title, value, caption, icon, tone = 'surface', to }: TileProps) {
  const violet = tone === 'violet';
  const body = (
    <>
      <span className="flex items-start justify-between gap-2">
        <span className="hr-sub-strong">{title}</span>
        <span className={cn('flex size-8 items-center justify-center rounded-full', violet ? 'bg-white text-hr-violet' : 'bg-hr-subtle')}>
          <HrIcon name={icon} size={16} />
        </span>
      </span>
      <span className="flex items-end justify-between gap-2">
        <span>
          <span className="hr-title-1 block tabular-nums">{value}</span>
          <span className={cn('hr-foot block', !violet && 'text-hr-muted')}>{caption}</span>
        </span>
        {to && <HrIcon name="chevron" size={20} />}
      </span>
    </>
  );
  const look = cn(
    'flex h-[148px] min-w-[150px] flex-1 flex-col justify-between rounded-hr-card border p-4',
    violet ? 'border-hr-violet bg-hr-violet text-white' : 'border-hr-line bg-hr-surface',
  );
  if (!to) return <div className={look}>{body}</div>;
  return <Link to={to} className={cn(look, 'transition-colors', violet ? 'hover:bg-[#6d28d9]' : 'hover:border-hr-line-strong')}>{body}</Link>;
}

const BANNER: Record<Tone, { box: string; icon: HrIconName; ink: string }> = {
  neutral: { box: 'border-hr-line-strong bg-hr-subtle', icon: 'info', ink: 'text-hr-ink' },
  accent: { box: 'border-hr-accent-line bg-hr-accent-subtle', icon: 'info', ink: 'text-hr-accent' },
  info: { box: 'border-hr-info-line bg-hr-info-bg', icon: 'info', ink: 'text-hr-info' },
  success: { box: 'border-hr-success-line bg-hr-success-bg', icon: 'check-circle', ink: 'text-hr-success' },
  warning: { box: 'border-hr-warning-line bg-hr-warning-bg', icon: 'warning', ink: 'text-hr-warning' },
  danger: { box: 'border-hr-danger-line bg-hr-danger-bg', icon: 'x-circle', ink: 'text-hr-danger' },
};

export function Banner({ tone, title, message, icon, action }: { tone: Tone; title: string; message?: ReactNode; icon?: HrIconName; action?: ReactNode }) {
  const look = BANNER[tone];
  return (
    <div role={tone === 'danger' ? 'alert' : 'status'} className={cn('flex items-start gap-2.5 rounded-hr-control border px-3.5 py-3', look.box)}>
      <HrIcon name={icon ?? look.icon} size={20} className={cn('mt-px shrink-0', look.ink)} />
      <div className="min-w-0 flex-1">
        <p className="hr-body-medium">{title}</p>
        {message && <p className="hr-foot">{message}</p>}
      </div>
      {action}
    </div>
  );
}

/** Something beside the page's main content did not load. */
export function LoadProblem({ what, error, onRetry }: { what: string; error: unknown; onRetry: () => void }) {
  return (
    <Banner
      tone="danger"
      title={`The ${what} did not load`}
      message={getApiErrorMessage(error, 'Check the connection, then try again.')}
      action={<Button look="secondary" size="small" onClick={onRetry}>Try again</Button>}
    />
  );
}

export function EmptyState({ icon, title, body, action }: { icon: HrIconName; title: string; body: string; action?: ReactNode }) {
  return (
    <Card className="flex flex-col items-center px-6 py-20 text-center">
      <span className="flex size-14 items-center justify-center rounded-hr-card bg-hr-subtle text-hr-muted"><HrIcon name={icon} size={26} /></span>
      <h2 className="hr-headline mt-3">{title}</h2>
      <p className="hr-sub mt-2 max-w-[320px] text-hr-muted">{body}</p>
      {action && <div className="mt-5">{action}</div>}
    </Card>
  );
}

export function DetailList({ children, className }: { children: ReactNode; className?: string }) {
  return <dl className={cn('rounded-hr-control border border-hr-line', className)}>{children}</dl>;
}

/** `longLabel`: the label goes over several lines, and the value keeps its room. */
export function DetailRow({ label, longLabel, children }: { label: string; longLabel?: boolean; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 px-4 py-3">
      <dt className={cn('hr-sub text-hr-muted', longLabel ? 'min-w-0' : 'shrink-0')}>{label}</dt>
      <dd className={cn('hr-body-medium text-right', longLabel ? 'shrink-0' : 'min-w-0 break-words')}>{children}</dd>
    </div>
  );
}

export function Note({ icon, children }: { icon: HrIconName; children: ReactNode }) {
  return (
    <p className="hr-foot flex items-start gap-2 text-hr-muted">
      <HrIcon name={icon} size={16} className="mt-px shrink-0" />
      <span>{children}</span>
    </p>
  );
}
