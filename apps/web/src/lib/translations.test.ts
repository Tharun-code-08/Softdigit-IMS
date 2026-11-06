import { describe, expect, it } from 'vitest';
import { translate } from './translations';

describe('translation fallback', () => {
  it('uses the language catalog for a supported locale', () => expect(translate('hi-IN', 'regional.save')).toBe('सहेजें'));
  it('falls back to English for unsupported locales', () => expect(translate('fr-FR', 'regional.title')).toBe('Localization and regional settings'));
});
