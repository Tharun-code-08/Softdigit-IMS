import { useEffect, useState } from 'react';

/** A value an admin often pastes elsewhere (an id, a code), with a copy button that says when it worked. */
export function CopyField({ label, value }: { label: string; value: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  useEffect(() => {
    if (state === 'idle') return;
    const id = setTimeout(() => setState('idle'), 2000);
    return () => clearTimeout(id);
  }, [state]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setState('copied');
    } catch {
      setState('failed');
    }
  };

  return (
    <span className="inline-flex max-w-full items-center gap-1.5 text-sm">
      <span className="text-slate-500">{label}</span>
      <code className="truncate rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-800" title={value}>
        {value}
      </code>
      <button type="button" onClick={copy} aria-label={`Copy ${label.toLowerCase()}`} className="rounded px-1.5 py-0.5 text-xs text-slate-600 hover:bg-slate-100">
        {state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed' : 'Copy'}
      </button>
    </span>
  );
}
