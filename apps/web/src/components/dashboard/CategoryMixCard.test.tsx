import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { CategoryMixCard, categorySlices } from './CategoryMixCard';

const navigate = vi.fn();
vi.mock('react-router-dom', async (orig) => ({ ...(await orig<typeof import('react-router-dom')>()), useNavigate: () => navigate }));

const many = Array.from({ length: 20 }, (_, i) => ({ category: `Cat ${String(i + 1).padStart(2, '0')}`, count: 40 - i }));

describe('categorySlices', () => {
  it('keeps the six largest categories and sums the rest into Other', () => {
    const { slices, total } = categorySlices(many);
    expect(total).toBe(many.reduce((s, r) => s + r.count, 0));
    expect(slices).toHaveLength(7);
    expect(slices.slice(0, 6).map((s) => s.label)).toEqual(['Cat 01', 'Cat 02', 'Cat 03', 'Cat 04', 'Cat 05', 'Cat 06']);
    expect(slices[6].label).toBe('Other (14 categories)');
    expect(slices[6].count).toBe(many.slice(6).reduce((s, r) => s + r.count, 0));
  });

  it('lists seven categories by name rather than an Other of one', () => {
    const { slices } = categorySlices(many.slice(0, 7));
    expect(slices.map((s) => s.label)).not.toContain(expect.stringMatching(/^Other/));
    expect(slices).toHaveLength(7);
  });

  it('leaves out empty categories', () => {
    expect(categorySlices([{ category: 'A', count: 3 }, { category: 'B', count: 0 }]).slices.map((s) => s.label)).toEqual(['A']);
  });
});

describe('CategoryMixCard', () => {
  it('shows the product total and opens Products filtered by a category', () => {
    render(<MemoryRouter><CategoryMixCard rows={many} animate={false} /></MemoryRouter>);
    const list = screen.getByTestId('category-mix-list');
    expect(within(list).getAllByRole('listitem')).toHaveLength(7);
    expect(within(list).queryByRole('button', { name: /Other/ })).toBeNull();
    fireEvent.click(within(list).getByRole('button', { name: /Cat 02: 39 products/ }));
    expect(navigate).toHaveBeenCalledWith('/products?category=Cat%2002');
  });
});
