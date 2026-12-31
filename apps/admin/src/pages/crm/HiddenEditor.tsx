import { answersToHide, hiddenFromRoles, HIDE_FROM } from '@/lib/crm-hidden';
import type { EditorProps } from './parts';

/** Which roles neither see nor change a field. The owner and admins always see everything. */
export function HiddenEditor({ setup, change }: EditorProps) {
  return (
    <section className="mt-6" aria-labelledby="hidden-heading">
      <h3 id="hidden-heading" className="text-sm font-semibold text-slate-900">
        Who must not see a field
      </h3>
      <p className="mt-1 text-sm text-slate-600">A ticked role neither sees nor changes it. The owner and admins see everything. What somebody types freely, such as the need or a note, is not covered.</p>
      <ul className="mt-2 divide-y divide-slate-200">
        {answersToHide(setup).map(({ key, label }) => {
          const roles = hiddenFromRoles(setup, key);
          return (
            <li key={key} className="py-2">
              <details>
                <summary className="cursor-pointer text-sm">
                  <span className="font-medium text-slate-900">{label}</span>
                  <span className="ml-2 text-slate-500">{roles.length ? `Hidden from ${HIDE_FROM.filter((one) => roles.includes(one.role)).map((one) => one.label).join(', ')}` : 'Everybody sees it'}</span>
                </summary>
                <fieldset className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
                  <legend className="sr-only">Hide {label} from</legend>
                  {HIDE_FROM.map(({ role, label: name }) => (
                    <label key={role} className="flex items-center gap-1.5 text-sm text-slate-700">
                      <input
                        type="checkbox"
                        aria-label={`Hide ${label} from ${name}`}
                        checked={roles.includes(role)}
                        onChange={(event) => {
                          const next = event.target.checked ? [...roles, role] : roles.filter((one) => one !== role);
                          const others = setup.hidden.filter((one) => one.key !== key);
                          change('hidden', next.length ? [...others, { key, roles: next }] : others);
                        }}
                      />
                      {name}
                    </label>
                  ))}
                </fieldset>
              </details>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
