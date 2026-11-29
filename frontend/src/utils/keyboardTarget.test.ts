import { describe, expect, it } from 'vitest';
import {
  classifyKeyboardTarget,
  keepFocusOnPress,
  pressLeavesFocusAlone,
  releaseStrayFocus,
} from './keyboardTarget';

describe('classifyKeyboardTarget', () => {
  it('recognizes native controls and descendants of buttons and links', () => {
    const host = document.createElement('div');
    host.innerHTML = '<button><span>Save</span></button><select></select><a href="#">Help</a>';

    for (const target of host.querySelectorAll('span, select, a')) {
      expect(classifyKeyboardTarget(target, '[data-el="search-input"]').isInteractive).toBe(true);
    }
  });

  it('recognizes applicable ARIA widgets', () => {
    for (const role of ['button', 'combobox', 'listbox', 'menuitem', 'option', 'switch', 'tab']) {
      const target = document.createElement('div');
      target.setAttribute('role', role);
      expect(classifyKeyboardTarget(target, '[data-el="search-input"]').isInteractive).toBe(true);
    }
  });

  it('keeps search inputs identifiable while treating them as editing controls', () => {
    const search = document.createElement('input');
    search.dataset.el = 'search-input';
    expect(classifyKeyboardTarget(search, '[data-el="search-input"]')).toEqual({
      isEditing: true,
      isInteractive: true,
      isSearch: true,
      usesArrowKeys: true,
      usesEscape: true,
    });
  });

  it('tells a plain button, which has no use for arrows or Escape, from controls that do', () => {
    const classify = (html: string) => {
      const host = document.createElement('div');
      host.innerHTML = html;
      return classifyKeyboardTarget(host.firstElementChild, '[data-el="search-input"]');
    };

    for (const plain of ['<button>Images</button>', '<a href="#">Help</a>']) {
      expect(classify(plain)).toMatchObject({
        isInteractive: true,
        usesArrowKeys: false,
        usesEscape: false,
      });
    }
    expect(classify('<select></select>')).toMatchObject({
      usesArrowKeys: true,
      usesEscape: true,
    });
    for (const role of ['combobox', 'listbox', 'menuitem', 'option', 'radio', 'slider', 'tab']) {
      expect(classify(`<div role="${role}"></div>`).usesArrowKeys).toBe(true);
    }
    // A button inside an option still sits in a widget that owns the arrows.
    const nested = document.createElement('div');
    nested.innerHTML = '<div role="option"><button>Pin</button></div>';
    expect(
      classifyKeyboardTarget(nested.querySelector('button'), '[data-el="search-input"]')
        .usesArrowKeys
    ).toBe(true);
    expect(classify('<textarea></textarea>')).toMatchObject({
      usesArrowKeys: true,
      usesEscape: true,
    });
  });

  it('treats anything that is not an element as free for every shortcut', () => {
    expect(classifyKeyboardTarget(null, '[data-el="search-input"]')).toEqual({
      isEditing: false,
      isInteractive: false,
      isSearch: false,
      usesArrowKeys: false,
      usesEscape: false,
    });
  });
});

describe('pressLeavesFocusAlone', () => {
  const target = (html: string, selector: string) => {
    const host = document.createElement('div');
    host.innerHTML = html;
    return host.querySelector(selector);
  };

  it('keeps focus where it is for buttons, tabs and links, and for what is inside them', () => {
    expect(pressLeavesFocusAlone(target('<button>Images</button>', 'button'))).toBe(true);
    expect(pressLeavesFocusAlone(target('<button><svg></svg></button>', 'svg'))).toBe(true);
    expect(pressLeavesFocusAlone(target('<div role="button">Pin</div>', 'div'))).toBe(true);
    expect(pressLeavesFocusAlone(target('<div role="tab">Text</div>', 'div'))).toBe(true);
    expect(pressLeavesFocusAlone(target('<a href="#">Help</a>', 'a'))).toBe(true);
  });

  it('lets fields that need focus take it', () => {
    expect(pressLeavesFocusAlone(target('<input />', 'input'))).toBe(false);
    expect(pressLeavesFocusAlone(target('<textarea></textarea>', 'textarea'))).toBe(false);
    expect(pressLeavesFocusAlone(target('<select></select>', 'select'))).toBe(false);
    expect(pressLeavesFocusAlone(target('<div contenteditable="true">note</div>', 'div'))).toBe(
      false
    );
    // A field wins even when it is wrapped in something button-like.
    expect(pressLeavesFocusAlone(target('<div role="button"><input /></div>', 'input'))).toBe(
      false
    );
  });

  it('does not interfere with presses on ordinary content', () => {
    expect(pressLeavesFocusAlone(target('<article><p>clip text</p></article>', 'p'))).toBe(false);
    expect(pressLeavesFocusAlone(null)).toBe(false);
    expect(pressLeavesFocusAlone(document)).toBe(false);
  });
});

describe('keepFocusOnPress', () => {
  const pressOn = (html: string, selector: string) => {
    const host = document.createElement('div');
    host.innerHTML = html;
    document.body.append(host);
    const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    host.addEventListener('mousedown', keepFocusOnPress, true);
    host.querySelector(selector)?.dispatchEvent(event);
    host.remove();
    return event;
  };

  it('cancels the press on a button so focus stays with the list', () => {
    expect(pressOn('<button><span>Images</span></button>', 'span').defaultPrevented).toBe(true);
  });

  it('lets a press reach a field or plain content untouched', () => {
    expect(pressOn('<input />', 'input').defaultPrevented).toBe(false);
    expect(pressOn('<p>clip text</p>', 'p').defaultPrevented).toBe(false);
  });
});

describe('releaseStrayFocus', () => {
  const focusNew = (tag: string) => {
    const element = document.createElement(tag);
    document.body.append(element);
    element.focus();
    expect(document.activeElement).toBe(element);
    return element;
  };

  it('drops focus from a button or select left over from the last interaction', () => {
    for (const keepEditing of [true, false]) {
      for (const tag of ['button', 'select']) {
        const element = focusNew(tag);
        releaseStrayFocus(document, keepEditing);
        expect(document.activeElement).toBe(document.body);
        element.remove();
      }
    }
  });

  it('keeps a text field focused while the window is active and releases it on hide', () => {
    const input = focusNew('input');
    releaseStrayFocus(document, true);
    expect(document.activeElement).toBe(input);

    releaseStrayFocus(document, false);
    expect(document.activeElement).toBe(document.body);
    input.remove();
  });

  it('is a no-op when nothing is focused', () => {
    expect(document.activeElement).toBe(document.body);
    releaseStrayFocus(document, false);
    expect(document.activeElement).toBe(document.body);
  });

  it('copes with a document that has no active element', () => {
    const blank = { activeElement: null } as unknown as Document;
    expect(() => releaseStrayFocus(blank, false)).not.toThrow();
    expect(() => releaseStrayFocus(blank, true)).not.toThrow();
  });
});
