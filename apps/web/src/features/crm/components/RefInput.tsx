import { ProductPicker } from '@/components/products/ProductPicker';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Button } from '@/components/ui/button';
import { useRecordComments } from '@/hooks/use-record-comments';
import { useCrmAccess } from '../access';
import { useSellableProducts, useShopPeople } from '../hooks';

/** The fields whose answer is chosen from something: a team member, a product, or a file attached to the lead. */
type Props = { id: string; label: string; value: string; onChange: (value: string) => void; shopId: string | null; current?: string };

export function PersonInput({ id, value, onChange, shopId, current }: Props) {
  const access = useCrmAccess();
  const { people } = useShopPeople(shopId ? [shopId] : access.shops.slice(0, 5).map((one) => one.id));
  const options = people.map((one) => ({ value: one.id, label: one.name }));
  // Who may not give leads away sees only themselves in the list: the colleague chosen before stays shown.
  if (value && current && !options.some((one) => one.value === value)) options.push({ value, label: current });
  return <ChoiceSelect id={id} value={value} emptyLabel="Not known" options={options} onValueChange={onChange} />;
}

export function ProductInput({ id, label, value, onChange, shopId }: Props) {
  const access = useCrmAccess();
  const shop = shopId ?? access.homeShopId;
  const products = useSellableProducts(shop ?? '', Boolean(shop));
  return (
    <div className="flex items-center gap-2">
      <ProductPicker id={id} ariaLabel={label} className="flex-1" products={products.data ?? []} value={value || undefined} disabled={products.isLoading} onSelect={(product) => onChange(product.id)} />
      {value ? <Button type="button" variant="ghost" size="sm" aria-label={`Clear ${label}`} onClick={() => onChange('')}>Clear</Button> : null}
    </div>
  );
}

/** A file is attached with a comment on the lead first; here it is only chosen. */
export function FileInput({ id, value, onChange, leadId }: Props & { leadId: string }) {
  const comments = useRecordComments('crm/leads', leadId);
  const files = (comments.data ?? []).filter((one) => !one.deleted).flatMap((one) => one.files).filter((one) => one.state === 'READY');
  return <ChoiceSelect id={id} value={value} emptyLabel={files.length > 0 ? 'No file' : 'Attach a file to the lead first'} options={files.map((one) => ({ value: one.id, label: one.name }))} onValueChange={onChange} />;
}
