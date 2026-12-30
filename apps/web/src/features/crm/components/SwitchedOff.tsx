import { EmptyState } from '@/components/shared';
import { Lock } from '@/components/ui/icons';

/** A page of a feature that SoftDigit left out of this company's CRM. */
export const SwitchedOff = ({ what }: { what: string }) => <EmptyState icon={Lock} title={`${what} is switched off`} description="SoftDigit looks after this setup for you. Ask us when you want to use it." />;
