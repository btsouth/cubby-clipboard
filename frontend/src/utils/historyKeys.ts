import type { KeyboardTargetState } from './keyboardTarget';

export type HistoryListKeyAction = 'move-selection' | 'copy-selected' | 'delete-selected' | null;

/**
 * What a key press in the History window does to the clip list, given where
 * the keyboard focus is.
 *
 * - Up and Down move the selection from anywhere the arrows are not already in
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
  event: { key: string; altKey?: boolean },
  target: Pick<KeyboardTargetState, 'isInteractive' | 'isSearch' | 'usesArrowKeys'>,
  isClipListFocusOwner: boolean
): HistoryListKeyAction {
  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    if (event.altKey) return null;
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
