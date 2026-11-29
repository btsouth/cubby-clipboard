import { describe, expect, it, vi } from 'vitest';
import { applyHistoryListKey, historyListKeyAction, searchRowsAreStale } from './historyKeys';
import { classifyKeyboardTarget } from './keyboardTarget';

const SEARCH = '[data-el="history-search-input"]';

function element(html: string): Element {
  const host = document.createElement('div');
  host.innerHTML = html;
  return host.firstElementChild as Element;
}

function action(
  key: string,
  target: Element,
  extra: { altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean } = {}
) {
  return historyListKeyAction(
    { key, ...extra },
    classifyKeyboardTarget(target, SEARCH),
    target.matches('[data-el="clip-list"]')
  );
}

describe('historyListKeyAction', () => {
  it('drives the list from the page body, where focus sits when the window opens', () => {
    expect(action('ArrowDown', document.body)).toBe('move-selection');
    expect(action('ArrowUp', document.body)).toBe('move-selection');
    expect(action('Enter', document.body)).toBe('copy-selected');
    expect(action('Delete', document.body)).toBe('delete-selected');
  });

  it('moves and copies from the search field but leaves Delete to the text', () => {
    const search = element('<input data-el="history-search-input" />');
    expect(action('ArrowDown', search)).toBe('move-selection');
    expect(action('ArrowUp', search)).toBe('move-selection');
    expect(action('Enter', search)).toBe('copy-selected');
    expect(action('Delete', search)).toBeNull();
  });

  it('leaves the arrows to the focused list, which moves the selection itself', () => {
    const list = element('<div data-el="clip-list" role="listbox" tabindex="0"></div>');
    expect(action('ArrowDown', list)).toBeNull();
    expect(action('ArrowUp', list)).toBeNull();
    expect(action('Enter', list)).toBe('copy-selected');
    expect(action('Delete', list)).toBe('delete-selected');
  });

  it('keeps Enter and Delete with a focused button but still lets the arrows through', () => {
    const button = element('<button>All</button>');
    expect(action('ArrowDown', button)).toBe('move-selection');
    expect(action('Enter', button)).toBeNull();
    expect(action('Delete', button)).toBeNull();
  });

  it('does nothing from controls that use these keys themselves', () => {
    for (const html of [
      '<select><option>Any time</option></select>',
      '<textarea></textarea>',
      '<input />',
    ]) {
      const control = element(html);
      expect(action('ArrowDown', control)).toBeNull();
      expect(action('Enter', control)).toBeNull();
      expect(action('Delete', control)).toBeNull();
    }
  });

  it('leaves modified arrows to the search text, so Shift+Up can select it', () => {
    const search = element('<input data-el="history-search-input" />');
    for (const modifier of ['shiftKey', 'ctrlKey', 'metaKey', 'altKey'] as const) {
      expect(action('ArrowUp', search, { [modifier]: true })).toBeNull();
      expect(action('ArrowDown', search, { [modifier]: true })).toBeNull();
      expect(action('ArrowDown', document.body, { [modifier]: true })).toBeNull();
    }
    // Shift still means plain text on Enter.
    expect(action('Enter', search, { shiftKey: true })).toBe('copy-selected');
  });

  it('ignores Alt+arrow and unrelated keys', () => {
    expect(action('ArrowDown', document.body, { altKey: true })).toBeNull();
    expect(action('Home', document.body)).toBeNull();
    expect(action('a', document.body)).toBeNull();
  });
});

describe('applyHistoryListKey', () => {
  const clips = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

  function press(
    key: string,
    target: Element,
    selectedId: string | null,
    extra: { shiftKey?: boolean; clips?: { id: string }[]; rowsAreStale?: boolean } = {}
  ) {
    const list = {
      rowsAreStale: extra.rowsAreStale,
      clips: extra.clips ?? clips,
      selectedId,
      select: vi.fn(),
      copy: vi.fn(),
      remove: vi.fn(),
    };
    const used = applyHistoryListKey(
      { key, shiftKey: extra.shiftKey },
      classifyKeyboardTarget(target, SEARCH),
      target.matches('[data-el="clip-list"]'),
      list
    );
    return { used, ...list };
  }

  it('moves the selection from the search field in the direction of the arrow', () => {
    const search = element('<input data-el="history-search-input" />');

    const down = press('ArrowDown', search, 'a');
    expect(down.used).toBe(true);
    expect(down.select).toHaveBeenCalledExactlyOnceWith('b');

    const up = press('ArrowUp', search, 'b');
    expect(up.used).toBe(true);
    expect(up.select).toHaveBeenCalledExactlyOnceWith('a');

    // Nothing selected yet: the first press lands on the first row.
    expect(press('ArrowDown', document.body, null).select).toHaveBeenCalledExactlyOnceWith('a');
  });

  it('leaves the key alone when there is nothing to move to', () => {
    const empty = press('ArrowDown', document.body, null, { clips: [] });
    expect(empty.used).toBe(false);
    expect(empty.select).not.toHaveBeenCalled();
  });

  it('copies the selected clip on Enter, as plain text with Shift', () => {
    const plain = press('Enter', document.body, 'b');
    expect(plain.used).toBe(true);
    expect(plain.copy).toHaveBeenCalledExactlyOnceWith('b', false);
    expect(plain.remove).not.toHaveBeenCalled();
    expect(plain.select).not.toHaveBeenCalled();

    const shifted = press('Enter', document.body, 'b', { shiftKey: true });
    expect(shifted.copy).toHaveBeenCalledExactlyOnceWith('b', true);
  });

  it('does not copy a row left over from the previous search', () => {
    const search = element('<input data-el="history-search-input" />');
    const stale = press('Enter', search, 'b', { rowsAreStale: true });
    expect(stale.used).toBe(true);
    expect(stale.copy).not.toHaveBeenCalled();

    const current = press('Enter', search, 'b', { rowsAreStale: false });
    expect(current.copy).toHaveBeenCalledExactlyOnceWith('b', false);
  });

  it('deletes the selected clip on Delete, but not from the search field', () => {
    const removed = press('Delete', document.body, 'c');
    expect(removed.used).toBe(true);
    expect(removed.remove).toHaveBeenCalledExactlyOnceWith('c');
    expect(removed.copy).not.toHaveBeenCalled();

    const typing = press('Delete', element('<input data-el="history-search-input" />'), 'c');
    expect(typing.used).toBe(false);
    expect(typing.remove).not.toHaveBeenCalled();
  });

  it('does not use Enter or Delete while nothing is selected', () => {
    for (const key of ['Enter', 'Delete']) {
      const result = press(key, document.body, null);
      expect(result.used).toBe(false);
      expect(result.copy).not.toHaveBeenCalled();
      expect(result.remove).not.toHaveBeenCalled();
    }
  });

  it('leaves every key to a control that owns it', () => {
    const button = element('<button>All</button>');
    for (const key of ['Enter', 'Delete', 'Home']) {
      const result = press(key, button, 'a');
      expect(result.used).toBe(false);
      expect(result.copy).not.toHaveBeenCalled();
      expect(result.remove).not.toHaveBeenCalled();
      expect(result.select).not.toHaveBeenCalled();
    }
  });
});

describe('searchRowsAreStale', () => {
  it('compares the rows query with the trimmed search box', () => {
    expect(searchRowsAreStale('nginx', 'nginx')).toBe(false);
    expect(searchRowsAreStale('nginx', '  nginx ')).toBe(false);
    expect(searchRowsAreStale('nginx', 'nginx error')).toBe(true);
    expect(searchRowsAreStale('', 'n')).toBe(true);
  });
});
