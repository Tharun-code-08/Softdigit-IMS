import { Link } from 'react-router-dom';
import { useModuleUsable } from '@/hooks/use-module-config';

/**
 * S16: an Inventory report that has a fuller version elsewhere (the books' profit and loss, the GST registers in
 * Compliance) links across to it, when that module is usable for this person.
 */
export function AcrossLink({ module, to, children }: { module: string; to: string; children: React.ReactNode }) {
  const usable = useModuleUsable();
  if (!usable(module)) return null;
  return (
    <p className="text-sm text-muted-foreground" data-testid="across-link">
      <Link to={to} className="font-medium text-primary hover:underline">
        {children}
      </Link>
    </p>
  );
}
