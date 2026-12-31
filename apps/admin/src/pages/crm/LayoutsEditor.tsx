import { LAYOUT_ROLES, PAGE_CARDS, type PageCard } from '@/lib/crm-layouts';
import { moved } from '@/lib/crm-setup-editing';
import { MoveButtons, type EditorProps } from './parts';

const ALL = PAGE_CARDS.map((one) => one.card);
const nameOf = (card: PageCard) => PAGE_CARDS.find((one) => one.card === card)!.label;

/** The side column of the lead page, per role: which cards, in which order. It hides no data; hidden fields do that. */
export function LayoutsEditor({ setup, change }: EditorProps) {
  return (
    <ul className="divide-y divide-slate-200">
      {LAYOUT_ROLES.map(({ role, label }) => {
        const own = setup.layouts.find((one) => one.role === role);
        const others = setup.layouts.filter((one) => one.role !== role);
        const set = (cards: PageCard[]) => change('layouts', [...others, { role, cards }]);
        const listed = own ? [...own.cards, ...ALL.filter((card) => !own.cards.includes(card))] : [];
        return (
          <li key={role} className="py-2">
            <details>
              <summary className="cursor-pointer text-sm">
                <span className="font-medium text-slate-900">{label}</span>
                <span className="ml-2 text-slate-500">{own ? `Own page: ${own.cards.length} of ${ALL.length} cards` : 'The usual page'}</span>
              </summary>
              {!own ? (
                <button type="button" className="mt-2 text-sm text-slate-900 underline" onClick={() => set(ALL)}>
                  Set a page for {label}
                </button>
              ) : (
                <div className="mt-2 space-y-1">
                  {listed.map((card) => {
                    const at = own.cards.indexOf(card);
                    return (
                      <div key={card} className="flex items-center gap-2 text-sm text-slate-700">
                        <label className="flex min-w-0 flex-1 items-center gap-1.5">
                          <input type="checkbox" aria-label={`Show ${nameOf(card)} to ${label}`} checked={at >= 0} onChange={(event) => set(event.target.checked ? [...own.cards, card] : own.cards.filter((one) => one !== card))} />
                          {nameOf(card)}
                        </label>
                        {at >= 0 && <MoveButtons name={`${nameOf(card)} for ${label}`} first={at === 0} last={at === own.cards.length - 1} onMove={(by) => set(moved(own.cards, at, by))} />}
                      </div>
                    );
                  })}
                  <button type="button" className="text-sm text-slate-900 underline" onClick={() => change('layouts', others)}>
                    Back to the usual page for {label}
                  </button>
                </div>
              )}
            </details>
          </li>
        );
      })}
    </ul>
  );
}
