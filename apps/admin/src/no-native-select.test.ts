import { describe, expect, it } from 'vitest';

// The source, not the page: the dropdown library itself renders a hidden native select inside forms.
const sources = import.meta.glob<string>('./**/*.tsx', { query: '?raw', import: 'default', eager: true });

describe('one dropdown everywhere', () => {
  it('has no native <select> outside the shared Select', () => {
    const files = Object.keys(sources).filter((path) => !path.includes('.test.'));
    expect(files.length).toBeGreaterThan(50);
    expect(files.filter((path) => /<select\b/.test(sources[path].replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')))).toEqual([]);
  });
});
