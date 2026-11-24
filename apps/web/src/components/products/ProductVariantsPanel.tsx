import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { getApiErrorMessage } from '@/lib/api-error';
import { useAddAttributeValues, useAttributes, useCreateAttribute, useGenerateVariants, useProductVariants, variantLabel } from '@/hooks/use-variants';

const splitValues = (text: string) => [...new Set(text.split(',').map((v) => v.trim()).filter(Boolean))].map((value) => ({ value }));

/**
 * B3.2a: a product's variants. A template lists its variants (sizes, colours) and can make more; a variant shows
 * its template and values; any other product can become a template by making variants from attributes.
 */
export function ProductVariantsPanel({ productId, canEdit, onOpenProduct }: { productId: string; canEdit: boolean; onOpenProduct?: (id: string) => void }) {
  const query = useProductVariants(productId);
  const attributes = useAttributes().data ?? [];
  const generate = useGenerateVariants();
  const createAttribute = useCreateAttribute();
  const addValues = useAddAttributeValues();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [newAttribute, setNewAttribute] = useState({ name: '', values: '' });
  const [moreValues, setMoreValues] = useState<Record<string, string>>({});
  const data = query.data;
  if (!data) return null;

  if (data.template) {
    return (
      <div className="space-y-1 text-sm" data-testid="product-variants">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Variant</p>
        <p>
          {variantLabel(data.values)} of{' '}
          <button type="button" className="font-mono text-primary underline" onClick={() => onOpenProduct?.(data.template!.id)}>
            {data.template.productCode}
          </button>
        </p>
      </div>
    );
  }

  const chosen = Object.entries(picked).filter(([, ids]) => ids.length);
  const count = chosen.length ? chosen.reduce((n, [, ids]) => n * ids.length, 1) : 0;
  // A template's variants vary by the attributes they already use.
  const usedAttributes = new Set(data.variants.flatMap((v) => v.variantValues.map((x) => x.attribute.id)));
  const toggle = (attributeId: string, valueId: string) =>
    setPicked((all) => {
      const ids = all[attributeId] ?? [];
      return { ...all, [attributeId]: ids.includes(valueId) ? ids.filter((id) => id !== valueId) : [...ids, valueId] };
    });
  const startOpen = () => {
    // A template starts from the values its variants have.
    const start: Record<string, string[]> = {};
    for (const v of data.variants) for (const x of v.variantValues) start[x.attribute.id] = [...new Set([...(start[x.attribute.id] ?? []), x.value.id])];
    setPicked(start);
    setOpen(true);
  };
  const submit = () =>
    generate.mutate(
      { productId, attributes: chosen.map(([attributeId, valueIds]) => ({ attributeId, valueIds })) },
      {
        onSuccess: (result) => {
          toast.success(result.created ? `Made ${result.created} variant${result.created === 1 ? '' : 's'}` : 'Every combination already has a variant');
          setOpen(false);
        },
        onError: (error) => toast.error(getApiErrorMessage(error, 'Could not make the variants')),
      },
    );

  return (
    <div className="space-y-2" data-testid="product-variants">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Variants</p>
        {canEdit && !open ? (
          <Button size="sm" variant="ghost" onClick={startOpen}>
            {data.isTemplate ? 'Make more' : 'Make variants'}
          </Button>
        ) : null}
      </div>
      {data.isTemplate ? (
        <ul className="space-y-1 text-sm" data-testid="variant-list">
          {data.variants.map((v) => (
            <li key={v.id} className="flex flex-wrap items-center justify-between gap-2">
              <button type="button" className="font-mono text-xs text-primary underline" onClick={() => onOpenProduct?.(v.id)}>
                {v.productCode}
              </button>
              <span className="text-muted-foreground">{variantLabel(v.variantValues)}</span>
            </li>
          ))}
        </ul>
      ) : !open ? (
        <p className="text-sm text-muted-foreground">No variants. Make sizes or colours of this product from attributes.</p>
      ) : null}
      {open ? (
        <div className="space-y-3 rounded-lg border p-3" data-testid="variant-generator">
          {attributes.map((attribute) => {
            const blocked = usedAttributes.size > 0 && !usedAttributes.has(attribute.id);
            return (
              <fieldset key={attribute.id} className="space-y-1" disabled={blocked}>
                <legend className="text-xs font-medium">
                  {attribute.name}
                  {blocked ? <span className="ml-1 font-normal text-muted-foreground">(this template's variants don't vary by it)</span> : null}
                </legend>
                <div className="flex flex-wrap gap-2">
                  {attribute.values.map((value) => (
                    <label key={value.id} className="flex items-center gap-1 rounded border px-2 py-0.5 text-xs">
                      <input type="checkbox" className="h-3.5 w-3.5 accent-primary" checked={(picked[attribute.id] ?? []).includes(value.id)} onChange={() => toggle(attribute.id, value.id)} />
                      {value.value}
                    </label>
                  ))}
                  {!blocked ? (
                    <span className="flex items-center gap-1">
                      <Input aria-label={`More ${attribute.name} values`} className="h-7 w-28 text-xs" placeholder="XL, XXL" value={moreValues[attribute.id] ?? ''} onChange={(e) => setMoreValues({ ...moreValues, [attribute.id]: e.target.value })} />
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7"
                        disabled={!splitValues(moreValues[attribute.id] ?? '').length}
                        onClick={() =>
                          addValues.mutate(
                            { id: attribute.id, values: splitValues(moreValues[attribute.id] ?? '') },
                            { onSuccess: () => setMoreValues({ ...moreValues, [attribute.id]: '' }), onError: (error) => toast.error(getApiErrorMessage(error, 'Could not add the values')) },
                          )
                        }
                      >
                        Add
                      </Button>
                    </span>
                  ) : null}
                </div>
              </fieldset>
            );
          })}
          {usedAttributes.size === 0 ? (
            <div className="flex flex-wrap items-end gap-2 border-t pt-2">
              <Input aria-label="New attribute name" className="h-8 w-28 text-xs" placeholder="Size" value={newAttribute.name} onChange={(e) => setNewAttribute({ ...newAttribute, name: e.target.value })} />
              <Input aria-label="New attribute values" className="h-8 w-40 text-xs" placeholder="S, M, L" value={newAttribute.values} onChange={(e) => setNewAttribute({ ...newAttribute, values: e.target.value })} />
              <Button
                size="sm"
                variant="outline"
                disabled={!newAttribute.name.trim() || !splitValues(newAttribute.values).length || createAttribute.isPending}
                onClick={() =>
                  createAttribute.mutate(
                    { name: newAttribute.name.trim(), values: splitValues(newAttribute.values) },
                    { onSuccess: () => setNewAttribute({ name: '', values: '' }), onError: (error) => toast.error(getApiErrorMessage(error, 'Could not add the attribute')) },
                  )
                }
              >
                New attribute
              </Button>
            </div>
          ) : null}
          <p className="text-xs text-muted-foreground" role="status">
            {count ? `${count} combination${count === 1 ? '' : 's'}; those without a variant yet are made, with this product's details, plants and units.` : 'Tick the values to make variants of.'}
          </p>
          <div className="flex gap-2">
            <Button size="sm" disabled={!count || count > 200 || generate.isPending} onClick={submit}>
              Make variants
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
