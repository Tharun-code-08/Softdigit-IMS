import { FLOW_JSON_VERSION } from './add-product.flow';
import { checkFlowJson, FLOW_LIMITS } from './flow-json-limits';
import { CHOICE_SLOTS, FIGURE_SLOTS, FILL_DRAFT_FIELDS, FILL_DRAFT_FLOW_JSON, FILL_DRAFT_SCREEN, TEXT_SLOTS } from './fill-draft.flow';

describe('the Missing details flow', () => {
  const screen = FILL_DRAFT_FLOW_JSON.screens[0]!;
  const children = screen.layout.children as Array<Record<string, unknown>>;

  it('keeps to Meta’s documented limits, endpoint-free, on the shared Flow JSON version', () => {
    expect(checkFlowJson(FILL_DRAFT_FLOW_JSON)).toEqual([]);
    expect(FILL_DRAFT_FLOW_JSON.version).toBe(FLOW_JSON_VERSION);
    expect(JSON.stringify(FILL_DRAFT_FLOW_JSON)).not.toContain('data_exchange');
    expect(children.length).toBeLessThanOrEqual(FLOW_LIMITS.components);
  });

  it('is one terminal screen that sends every slot back by name', () => {
    expect(screen).toMatchObject({ id: FILL_DRAFT_SCREEN, terminal: true, success: true });
    const footer = children.find((c) => c.type === 'Footer') as { 'on-click-action': { name: string; payload: Record<string, string> } };
    expect(footer['on-click-action'].name).toBe('complete');
    expect(Object.keys(footer['on-click-action'].payload)).toEqual([...FILL_DRAFT_FIELDS]);
    expect(FILL_DRAFT_FIELDS).toHaveLength(CHOICE_SLOTS + TEXT_SLOTS + FIGURE_SLOTS);
  });

  it('every slot is shown, labelled and required only through its data, so the form shows only what is missing', () => {
    for (const c of children.filter((x) => x.name)) {
      expect(c.visible).toMatch(/^\$\{data\.[a-z]\d+_show\}$/);
      expect(c.required).toBe(c.visible);
      if (c.type === 'TextInput') {
        expect(c.label).toMatch(/^\$\{data\.[tf]\d+_label\}$/);
        expect(c['helper-text']).toMatch(/^\$\{data\.[tf]\d+_help\}$/);
      }
    }
  });

  it('a dropdown’s label is not dynamic in Meta’s reference, so each one is introduced by a text that is, shown with it', () => {
    const dropdowns = children.map((c, i) => [c, i] as const).filter(([c]) => c.type === 'Dropdown');
    expect(dropdowns).toHaveLength(CHOICE_SLOTS);
    for (const [d, i] of dropdowns) {
      expect(d.label).toBe('Choose');
      const intro = children[i - 1]!;
      expect(intro).toMatchObject({ type: 'TextBody', visible: d.visible });
      expect(String(intro.text)).toMatch(/^\$\{data\.c\d+_text\}$/);
    }
  });

  it('numbers use the number keyboard, names the text one', () => {
    for (const c of children.filter((x) => x.type === 'TextInput')) expect(c['input-type']).toBe(String(c.name).startsWith('f') ? 'number' : 'text');
  });
});
