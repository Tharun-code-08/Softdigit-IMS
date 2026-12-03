import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { chosenDimensions, type Dimension } from '@/hooks/accounting/use-dimensions';
import { DimensionTags, DocumentDimensionFields, hasDimensions } from './DocumentDimensionFields';

let dimensions: Dimension[] = [];
vi.mock('@/hooks/accounting/use-dimensions', async (importActual) => ({
  ...(await importActual<typeof import('@/hooks/accounting/use-dimensions')>()),
  useDocumentDimensions: () => ({ data: dimensions }),
}));

const project: Dimension = {
  id: 'd-proj',
  name: 'Project',
  requiredOnPnl: false,
  isActive: true,
  sortOrder: 0,
  values: [
    { id: 'p1', dimensionId: 'd-proj', code: 'P-1', name: 'Fit-out', isActive: true },
    { id: 'p0', dimensionId: 'd-proj', code: 'P-0', name: 'Old', isActive: false },
  ],
};
const region: Dimension = { id: 'd-reg', name: 'Region', requiredOnPnl: false, isActive: false, sortOrder: 1, values: [{ id: 'r1', dimensionId: 'd-reg', code: 'N', name: 'North', isActive: true }] };

describe('document dimension pickers (slice 10.1b)', () => {
  it('shows nothing for a company without dimensions', () => {
    dimensions = [];
    const { container } = render(<DocumentDimensionFields idPrefix="x" value={{}} onChange={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('offers dimensions in use and values in use, keeping one already chosen', () => {
    dimensions = [project, region];
    const onChange = vi.fn();
    const { rerender } = render(<DocumentDimensionFields idPrefix="x" value={{}} onChange={onChange} />);
    expect(screen.queryByLabelText('Region')).not.toBeInTheDocument();
    const picker = screen.getByLabelText('Project') as HTMLSelectElement;
    expect([...picker.options].map((o) => o.textContent)).toEqual(['No Project', 'P-1 · Fit-out']);
    fireEvent.change(picker, { target: { value: 'p1' } });
    expect(onChange).toHaveBeenCalledWith({ 'd-proj': 'p1' });
    rerender(<DocumentDimensionFields idPrefix="x" value={{ 'd-proj': 'p0', 'd-reg': 'r1' }} onChange={onChange} />);
    expect([...(screen.getByLabelText('Project') as HTMLSelectElement).options].map((o) => o.textContent)).toContain('P-0 · Old (not in use)');
    expect(screen.getByLabelText('Region')).toBeInTheDocument();
  });

  it('shows chosen values as tags, and leaves out blanks when sending', () => {
    dimensions = [project, region];
    render(<DimensionTags dimensions={{ 'd-proj': 'p1', 'd-reg': 'r1', unknown: 'x' }} />);
    expect(screen.getByTestId('dimension-tags')).toHaveTextContent('Project: P-1 · Fit-outRegion: N · North');
    expect(hasDimensions({ 'd-proj': '' })).toBe(false);
    expect(chosenDimensions({ 'd-proj': 'p1', 'd-reg': '' })).toEqual({ 'd-proj': 'p1' });
    expect(chosenDimensions({ 'd-proj': '' })).toBeUndefined();
  });
});
