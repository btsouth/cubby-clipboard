import { describe, expect, it } from 'vitest';
import { historyListKeyAction } from './historyKeys';
import { classifyKeyboardTarget } from './keyboardTarget';

const SEARCH = '[data-el="history-search-input"]';

function element(html: string): Element {
  const host = document.createElement('div');
  host.innerHTML = html;
  return host.firstElementChild as Element;
}

function action(key: string, target: Element, extra: { altKey?: boolean } = {}) {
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

  it('ignores Alt+arrow and unrelated keys', () => {
    expect(action('ArrowDown', document.body, { altKey: true })).toBeNull();
    expect(action('Home', document.body)).toBeNull();
    expect(action('a', document.body)).toBeNull();
  });
});
