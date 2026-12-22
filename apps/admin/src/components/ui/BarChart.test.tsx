import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BarChart } from './BarChart';

describe('BarChart', () => {
  it('scales each bar to the tallest, in a column as tall as the chart', () => {
    render(<BarChart label="Cost per day" colours={['a', 'b']} bars={[{ key: '1', title: 'Mon', values: [3, 1] }, { key: '2', title: 'Tue', values: [2, 0] }, { key: '3', title: 'Wed', values: [0, 0] }]} />);
    const chart = screen.getByRole('img', { name: 'Cost per day' });
    const bars = [...chart.querySelectorAll<HTMLElement>('[data-bar]')];
    expect(bars.map((bar) => bar.style.height)).toEqual(['100%', '50%', '0%']);
    // Without a full-height column a percentage bar has nothing to measure against and draws nothing.
    for (const bar of bars) expect(bar.parentElement).toHaveClass('h-full');
  });
});
