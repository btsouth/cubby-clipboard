const INTERACTIVE_SELECTOR = [
  'button',
  'select',
  'a[href]',
  '[contenteditable="true"]',
  '[role="button"]',
  '[role="checkbox"]',
  '[role="combobox"]',
  '[role="listbox"]',
  '[role="menuitem"]',
  '[role="option"]',
  '[role="radio"]',
  '[role="slider"]',
  '[role="switch"]',
  '[role="tab"]',
  '[role="textbox"]',
].join(',');

/** Controls where the arrow keys already mean something. */
const ARROW_KEY_SELECTOR = [
  'select',
  '[role="combobox"]',
  '[role="listbox"]',
  '[role="menuitem"]',
  '[role="option"]',
  '[role="radio"]',
  '[role="slider"]',
  '[role="tab"]',
].join(',');

/** Controls a mouse press should activate without taking keyboard focus. */
const PRESS_WITHOUT_FOCUS_SELECTOR = 'button, [role="button"], [role="tab"], a[href]';
const NEEDS_FOCUS_SELECTOR = 'input, textarea, select, [contenteditable="true"], [role="textbox"]';

export interface KeyboardTargetState {
  isEditing: boolean;
  isInteractive: boolean;
  isSearch: boolean;
  /** Up and Down belong to the focused control (a select, a slider, a tab). */
  usesArrowKeys: boolean;
  /** Escape belongs to the focused control (a text field, a select's popup). */
  usesEscape: boolean;
}

export function classifyKeyboardTarget(
  target: EventTarget | null,
  searchSelector: string
): KeyboardTargetState {
  if (!(target instanceof Element)) {
    return {
      isEditing: false,
      isInteractive: false,
      isSearch: false,
      usesArrowKeys: false,
      usesEscape: false,
    };
  }

  const isEditing =
    target.closest('input, textarea, [contenteditable="true"], [role="textbox"]') !== null;
  return {
    isEditing,
    isInteractive: isEditing || target.closest(INTERACTIVE_SELECTOR) !== null,
    isSearch: target.matches(searchSelector),
    usesArrowKeys: isEditing || target.closest(ARROW_KEY_SELECTOR) !== null,
    usesEscape: isEditing || target.closest('select') !== null,
  };
}

/**
 * Whether a mouse press on `target` should leave keyboard focus where it is.
 *
 * The flyout is one keyboard surface: arrows move the selection, Enter pastes,
 * Escape closes. Clicking a filter tab or a card's pin button used to move
 * focus onto that button, and from there every one of those keys was dead (or,
 * for Enter, pressed the button again), on this open and the next. A press on a
 * button still clicks it. It just does not take the keyboard with it.
 *
 * Fields that need focus to work at all (inputs, selects) are left alone.
 */
export function pressLeavesFocusAlone(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest(NEEDS_FOCUS_SELECTOR) !== null) return false;
  return target.closest(PRESS_WITHOUT_FOCUS_SELECTOR) !== null;
}

/** Mouse-down handler for a surface whose buttons should not take focus. */
export function keepFocusOnPress(event: {
  target: EventTarget | null;
  preventDefault: () => void;
}): void {
  if (pressLeavesFocusAlone(event.target)) event.preventDefault();
}

/**
 * Drop focus from a leftover control so the next keystroke goes to the
 * document. Called when the flyout hides and again when it shows, so a control
 * focused by an earlier interaction cannot swallow the first keys of an open.
 * A text field keeps focus only while the window is active; on hide it is
 * released too.
 */
export function releaseStrayFocus(doc: Document, keepEditing: boolean): void {
  const active = doc.activeElement;
  if (!(active instanceof HTMLElement) || active === doc.body) return;
  if (keepEditing && active.matches('input, textarea, [contenteditable="true"]')) return;
  active.blur();
}
