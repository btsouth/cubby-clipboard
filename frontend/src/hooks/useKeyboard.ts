import { useEffect, useRef } from 'react';
import { classifyKeyboardTarget } from '../utils/keyboardTarget';

interface KeyboardOptions {
  disabled?: boolean;
  onClose?: () => void;
  onSearch?: () => void;
  onDelete?: () => void;
  onPin?: () => void;
  onNavigateUp?: () => void;
  onNavigateDown?: () => void;
  onPaste?: () => void;
  onPastePlainText?: () => void;
  onCopy?: () => void;
}

export function useKeyboard(options: KeyboardOptions) {
  const optionsRef = useRef(options);

  useEffect(() => {
    optionsRef.current = options;
  }, [options]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;

      const current = optionsRef.current;
      if (current.disabled) return;
      const { isInteractive, isSearch, usesArrowKeys, usesEscape } = classifyKeyboardTarget(
        e.target,
        '[data-el="search-input"]'
      );
      const canNavigateHistory = !isInteractive || isSearch;
      // Enter and Delete stay with a focused control: Enter presses a button,
      // and neither should act on a clip from inside one. Escape and the arrow
      // keys mean nothing to a plain button, so they keep working from there.
      // Otherwise tabbing to (or being left on) a button made the flyout
      // impossible to close or navigate from the keyboard.
      const canClose = canNavigateHistory || !usesEscape;
      const canMoveSelection = canNavigateHistory || !usesArrowKeys;
      const isRepeatableAction = e.key === 'ArrowUp' || e.key === 'ArrowDown';

      if (e.repeat && !isRepeatableAction) return;

      if (e.key === 'Escape' && canClose && current.onClose) {
        e.preventDefault();
        current.onClose();
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key === 'f' && current.onSearch) {
        e.preventDefault();
        current.onSearch();
        return;
      }

      if (!isInteractive && e.key === 'Delete' && current.onDelete) {
        e.preventDefault();
        current.onDelete();
        return;
      }

      // Ctrl+P, not bare "p": every printable key is claimed by type-to-search
      // (App's focusSearchOnTyping), so a bare-letter binding here would fire
      // alongside it — typing "password" used to toggle pin state.
      if (canNavigateHistory && (e.ctrlKey || e.metaKey) && e.key === 'p' && current.onPin) {
        e.preventDefault();
        current.onPin();
        return;
      }

      if (canMoveSelection && e.key === 'ArrowUp' && current.onNavigateUp) {
        e.preventDefault();
        current.onNavigateUp();
        return;
      }

      if (canMoveSelection && e.key === 'ArrowDown' && current.onNavigateDown) {
        e.preventDefault();
        current.onNavigateDown();
        return;
      }

      if (canNavigateHistory && e.key === 'Enter' && e.shiftKey && current.onPastePlainText) {
        e.preventDefault();
        current.onPastePlainText();
        return;
      }

      if (canNavigateHistory && e.key === 'Enter' && (e.ctrlKey || e.metaKey) && current.onCopy) {
        e.preventDefault();
        current.onCopy();
        return;
      }

      if (canNavigateHistory && e.key === 'Enter' && current.onPaste) {
        e.preventDefault();
        current.onPaste();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, []);
}
