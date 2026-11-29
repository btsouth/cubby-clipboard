import type { KeyboardTargetState } from './keyboardTarget';
import { steppedSelection } from './listNavigation';

export type HistoryListKeyAction = 'move-selection' | 'copy-selected' | 'delete-selected' | null;

/**
 * What a key press in the History window does to the clip list, given where
 * the keyboard focus is.
 *
 * - Up and Down, with no modifier, move the selection from anywhere the arrows are not already in
 *   use, the search field included. They used to work only while the list
 *   itself had focus, which nothing gave it on open, so the footer's "Select"
 *   hint did nothing until the list was clicked. The focused list handles its
 *   own arrows (ClipList), so it is left out here or each press would move two
 *   rows.
 * - Enter copies the selected clip from the page, the focused list, and the
 *   search field, so a search can be finished from the keyboard. On a focused
 *   button Enter belongs to the button.
 * - Delete removes the selected clip from the page and the focused list only.
 *   In the search field it is a text-editing key.
 */
export function historyListKeyAction(
  event: {
    key: string;
    altKey?: boolean;
    ctrlKey?: boolean;
    metaKey?: boolean;
    shiftKey?: boolean;
  },
  target: Pick<KeyboardTargetState, 'isInteractive' | 'isSearch' | 'usesArrowKeys'>,
  isClipListFocusOwner: boolean
): HistoryListKeyAction {
  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    // With a modifier the arrows are text keys (Shift selects, Ctrl moves by
    // paragraph) or belong to the system, so they are left alone.
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return null;
    return target.isSearch || !target.usesArrowKeys ? 'move-selection' : null;
  }
  if (event.key === 'Enter') {
    return target.isSearch || !target.isInteractive || isClipListFocusOwner
      ? 'copy-selected'
      : null;
  }
  if (event.key === 'Delete') {
    return !target.isInteractive || isClipListFocusOwner ? 'delete-selected' : null;
  }
  return null;
}

/**
 * Whether the visible rows came from an older search than the one typed.
 * The box is compared trimmed, the same form the search is sent in.
 */
export function searchRowsAreStale(visibleQuery: string, typedQuery: string): boolean {
  return visibleQuery !== typedQuery.trim();
}

export interface HistoryListKeyContext {
  clips: readonly { id: string }[];
  selectedId: string | null;
  select: (id: string) => void;
  /** Shift+Enter copies as plain text. */
  copy: (id: string, plainText: boolean) => void;
  remove: (id: string) => void;
  /**
   * The visible rows were loaded for an older search than the one in the box.
   * Enter then waits: the selected row may be one the new search drops.
   */
  rowsAreStale?: boolean;
}

/**
 * Carry out a key press on the History list. Returns true when the key was
 * used, so the caller can stop its default action (the caret jumping in the
 * search field, Enter pressing something else).
 */
export function applyHistoryListKey(
  event: {
    key: string;
    altKey?: boolean;
    ctrlKey?: boolean;
    metaKey?: boolean;
    shiftKey?: boolean;
  },
  target: Pick<KeyboardTargetState, 'isInteractive' | 'isSearch' | 'usesArrowKeys'>,
  isClipListFocusOwner: boolean,
  list: HistoryListKeyContext
): boolean {
  const action = historyListKeyAction(event, target, isClipListFocusOwner);
  if (action === 'move-selection') {
    const nextId = steppedSelection(
      list.clips,
      list.selectedId,
      event.key === 'ArrowUp' ? 'ArrowUp' : 'ArrowDown'
    );
    if (nextId === null) return false;
    list.select(nextId);
    return true;
  }
  if (action === null || list.selectedId === null) return false;
  if (action === 'copy-selected') {
    // Still used, so Enter does nothing else while the results catch up.
    if (list.rowsAreStale) return true;
    list.copy(list.selectedId, event.shiftKey === true);
  } else {
    list.remove(list.selectedId);
  }
  return true;
}
