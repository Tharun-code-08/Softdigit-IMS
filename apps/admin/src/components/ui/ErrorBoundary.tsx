import { Component, type ErrorInfo, type ReactNode } from 'react';
import { buttonClass } from './button';

type Props = { children: ReactNode };
type State = { failed: boolean };

/**
 * Catches a page that throws while rendering, so the sidebar and top bar stay usable. Shows no error details (they
 * can hold data); the console has them in development. Layout keys it by path, so moving to another page resets it.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    if (import.meta.env.DEV) console.error('Page failed to render', error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-800">
        <p className="font-medium">This page could not be shown.</p>
        <p className="mt-1">Reload to try again. If it keeps happening, the page has a fault; the rest of the admin still works.</p>
        <button type="button" onClick={() => window.location.reload()} className={buttonClass('secondary', 'sm', 'mt-3')}>
          Reload
        </button>
      </div>
    );
  }
}
