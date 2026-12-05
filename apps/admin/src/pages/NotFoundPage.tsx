import { Link } from 'react-router-dom';
import { buttonClass } from '@/components/ui/button';

export function NotFoundPage() {
  return (
    <section className="mx-auto max-w-md py-16 text-center">
      <p className="text-sm font-medium text-slate-500">404</p>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">Page not found</h1>
      <p className="mt-2 text-sm text-slate-600">This address is not a page in the admin. It may have moved, or the link was mistyped.</p>
      <Link to="/tenants" className={buttonClass('primary', 'md', 'mt-6')}>
        Go to tenants
      </Link>
    </section>
  );
}
