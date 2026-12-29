import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createPortal } from 'react-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { rowOpenProps } from './row-open';

function Row({ onOpen }: { onOpen?: () => void }) {
  return (
    <table>
      <tbody>
        <tr data-testid="row" {...rowOpenProps(onOpen)}>
          <td>
            <input type="checkbox" aria-label="Select" />
          </td>
          <td data-testid="name">
            <span>Blue pen</span>
          </td>
          <td>
            <a href="#other">A link</a>
          </td>
          <td>
            <label>
              <input type="radio" /> Choose
            </label>
          </td>
          <td>
            <span role="menuitem">
              <span>Menu entry</span>
            </span>
          </td>
          <td data-testid="actions">
            <button type="button">Edit</button>
            <button type="button" disabled>
              Delete
            </button>
            {createPortal(<div data-testid="portalled">Drawn elsewhere</div>, document.body)}
          </td>
        </tr>
      </tbody>
    </table>
  );
}

function setup() {
  const onOpen = vi.fn();
  render(<Row onOpen={onOpen} />);
  return { onOpen, user: userEvent.setup() };
}

afterEach(() => {
  window.getSelection()?.removeAllRanges();
});

describe('rowOpenProps', () => {
  it('opens the record when a plain part of the row is clicked', async () => {
    const { onOpen, user } = setup();
    await user.click(screen.getByText('Blue pen'));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['check box', () => screen.getByRole('checkbox')],
    ['link', () => screen.getByRole('link')],
    ['label', () => screen.getByText('Choose')],
    ['menu item', () => screen.getByText('Menu entry')],
    ['button', () => screen.getByRole('button', { name: 'Edit' })],
  ])('leaves a %s to do its own job', async (_, find) => {
    const { onOpen, user } = setup();
    await user.click(find());
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('does not open on a miss beside a check box', () => {
    const { onOpen } = setup();
    fireEvent.click(screen.getByRole('checkbox').closest('td')!);
    expect(onOpen).not.toHaveBeenCalled();
  });

  /* A disabled button does not take clicks in the app's styles, so the click lands on its cell. */
  it('does not open from the cell of a disabled button', () => {
    const { onOpen } = setup();
    fireEvent.click(screen.getByTestId('actions'));
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('ignores clicks in a menu or window drawn outside the row', async () => {
    const { onOpen, user } = setup();
    await user.click(screen.getByTestId('portalled'));
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('does not open while text of the row is selected', () => {
    const { onOpen } = setup();
    const range = document.createRange();
    range.selectNodeContents(screen.getByTestId('name'));
    window.getSelection()!.addRange(range);
    fireEvent.click(screen.getByText('Blue pen'));
    expect(onOpen).not.toHaveBeenCalled();
  });

  it.each(['ctrlKey', 'metaKey', 'shiftKey'])('ignores a click with %s held', (key) => {
    const { onOpen } = setup();
    fireEvent.click(screen.getByText('Blue pen'), { [key]: true });
    expect(onOpen).not.toHaveBeenCalled();
  });

  it.each(['{Enter}', ' '])('opens from the keyboard (%s) when the row has the focus', async (key) => {
    const { onOpen, user } = setup();
    screen.getByTestId('row').focus();
    await user.keyboard(key);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('leaves Enter to a control inside the row', async () => {
    const { onOpen, user } = setup();
    screen.getByRole('button', { name: 'Edit' }).focus();
    await user.keyboard('{Enter}');
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('adds nothing to a row with nothing to open', () => {
    render(<Row />);
    expect(screen.getByTestId('row')).not.toHaveAttribute('tabindex');
    expect(screen.getByTestId('row')).not.toHaveAttribute('data-row-open');
    expect(rowOpenProps(undefined)).toEqual({});
  });
});
