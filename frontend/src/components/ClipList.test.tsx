import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ClipboardItem } from '../types';
import { ClipList } from './ClipList';

const clips: ClipboardItem[] = [
  {
    id: 'first',
    clip_type: 'text',
    content: 'First clip',
    preview: 'First clip',
    folder_id: null,
    is_pinned: false,
    created_at: '2026-08-23T12:00:00Z',
    source_app: 'Notepad',
    source_icon: null,
    metadata: null,
    ocr_match: null,
  },
  {
    id: 'second',
    clip_type: 'text',
    content: 'Second clip',
    preview: 'Second clip',
    folder_id: null,
    is_pinned: false,
    created_at: '2026-08-23T12:01:00Z',
    source_app: 'Notepad',
    source_icon: null,
    metadata: null,
    ocr_match: null,
  },
];

beforeAll(() => {
  HTMLElement.prototype.scrollTo = vi.fn();
  HTMLElement.prototype.scrollIntoView = vi.fn();
});

afterEach(cleanup);

function listProps(overrides: Partial<ComponentProps<typeof ClipList>> = {}) {
  return {
    clips,
    isLoading: false,
    hasMore: false,
    resetToken: 0,
    density: 'comfortable' as const,
    selectedClipId: 'first',
    loadError: false,
    emptyTitle: 'No clips',
    emptyDescription: 'Copy something.',
    onSelectClip: vi.fn(),
    onPaste: vi.fn(),
    onCopy: vi.fn(),
    onTogglePin: vi.fn(),
    onLoadMore: vi.fn(),
    onRetry: vi.fn(),
    keyboardNavigation: true,
    ...overrides,
  };
}

describe('ClipList History focus model', () => {
  it('owns focus and exposes the selected option as its active descendant', () => {
    const props = listProps();
    const { rerender } = render(<ClipList {...props} />);
    const listbox = screen.getByRole('listbox', { name: 'Clipboard history' });

    expect(listbox).toHaveAttribute('tabindex', '0');
    expect(listbox).toHaveAttribute('aria-activedescendant', 'clip-option-first');
    expect(screen.getAllByRole('option')[0]).toHaveAttribute('aria-posinset', '1');

    listbox.focus();
    rerender(
      <ClipList
        {...props}
        clips={[...clips, { ...clips[1], id: 'third', content: 'Third clip' }]}
        selectedClipId="second"
        hasMore
      />
    );

    expect(document.activeElement).toBe(listbox);
    expect(listbox).toHaveAttribute('aria-activedescendant', 'clip-option-second');

    rerender(<ClipList {...props} clips={[clips[1]]} selectedClipId="second" resetToken={1} />);
    expect(document.activeElement).toBe(listbox);
    expect(listbox).toHaveAttribute('aria-activedescendant', 'clip-option-second');
  });

  it('moves selection with arrows only while the listbox owns the key', () => {
    const onSelectClip = vi.fn();
    render(
      <ClipList {...listProps({ onSelectClip, selectable: true, checkedIds: new Set<string>() })} />
    );
    const listbox = screen.getByRole('listbox');

    fireEvent.keyDown(listbox, { key: 'ArrowDown' });
    expect(onSelectClip).toHaveBeenCalledWith('second');

    onSelectClip.mockClear();
    fireEvent.keyDown(screen.getAllByRole('checkbox')[0], { key: 'ArrowDown' });
    expect(onSelectClip).not.toHaveBeenCalled();
  });

  it('keeps mouse and modifier multi-select gestures unchanged', () => {
    const onPaste = vi.fn();
    const onToggleSelect = vi.fn();
    render(
      <ClipList
        {...listProps({
          onPaste,
          selectable: true,
          checkedIds: new Set<string>(),
          onToggleSelect,
        })}
      />
    );
    const listbox = screen.getByRole('listbox');
    const firstOption = screen.getAllByRole('option')[0];

    fireEvent.mouseDown(firstOption);
    fireEvent.click(firstOption);
    expect(document.activeElement).toBe(listbox);
    expect(onPaste).toHaveBeenCalledOnce();

    fireEvent.click(firstOption, { ctrlKey: true });
    expect(onToggleSelect).toHaveBeenCalledWith('first', 0, expect.anything());
  });
});

describe('ClipList card actions', () => {
  // The History window passes no menu handler. Its rows used to show a "More
  // actions" button anyway, and clicking it did nothing.
  it('offers "More actions" only where there is a menu to open', () => {
    const { unmount } = render(<ClipList {...listProps()} />);
    expect(screen.queryByRole('button', { name: 'More clip actions' })).toBeNull();
    // The other row actions are still there.
    expect(screen.getAllByRole('button', { name: 'Copy clip' })).toHaveLength(2);
    unmount();

    const onCardContextMenu = vi.fn();
    const props = listProps({ onCardContextMenu });
    render(<ClipList {...props} />);
    const more = screen.getAllByRole('button', { name: 'More clip actions' });
    expect(more).toHaveLength(2);

    fireEvent.click(more[1]);
    expect(onCardContextMenu).toHaveBeenCalledOnce();
    expect(onCardContextMenu).toHaveBeenCalledWith(expect.anything(), 'second');
    // Opening the menu is not a click on the row underneath.
    expect(props.onSelectClip).not.toHaveBeenCalled();
    expect(props.onPaste).not.toHaveBeenCalled();
  });

  it('still suppresses the native menu on right-click when there is no handler', () => {
    render(<ClipList {...listProps()} />);
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    screen.getAllByRole('option')[0].dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });
});

describe('ClipList search results', () => {
  // A text hit deep in a long clip used to render as its unrelated first
  // lines, with nothing to say why it matched.
  it('shows where a text clip matched when the backend sends a snippet', () => {
    const hit: ClipboardItem = {
      ...clips[0],
      id: 'log',
      content: 'service started normally',
      preview: 'service started normally',
      text_match: { before: '…error in the ', matched: 'nginx', after: ' config on line 12' },
    };
    render(<ClipList {...listProps({ clips: [hit, clips[1]], selectedClipId: 'log' })} />);

    const options = screen.getAllByRole('option');
    const snippet = options[0].querySelector('[data-el="text-match"]');
    expect(snippet).not.toBeNull();
    expect(snippet).toHaveTextContent('…error in the nginx config on line 12');
    expect(snippet?.querySelector('mark')).toHaveTextContent(/^nginx$/);
    // The clip's own first line is still there to say which clip this is.
    expect(options[0]).toHaveTextContent('service started normally');

    // A row without a snippet renders exactly as before.
    expect(options[1].querySelector('[data-el="text-match"]')).toBeNull();
    expect(options[1]).toHaveTextContent('Second clip');
  });
});
