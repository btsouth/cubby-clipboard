import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FlyoutHeader } from './FlyoutHeader';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function headerProps(overrides: Partial<ComponentProps<typeof FlyoutHeader>> = {}) {
  return {
    searchQuery: '',
    onSearchChange: vi.fn(),
    contentFilter: 'all' as const,
    onContentFilterChange: vi.fn(),
    folders: [
      { id: 'work', name: 'Work', icon: null, color: null, is_system: false, item_count: 2 },
    ],
    selectedFolder: null,
    onSelectFolder: vi.fn(),
    onAddFolder: vi.fn(),
    onOpenHistoryMenu: vi.fn(),
    onOpenHistoryWindow: vi.fn(),
    onOpenSettings: vi.fn(),
    selectedClipId: null,
    hasClipListbox: true,
    ...overrides,
  };
}

// A focused select turns Up and Down into "change folder" and swallows
// Escape, so it must not keep the keyboard once the choice is made.
describe('FlyoutHeader folder filter', () => {
  it('applies the chosen folder and hands the keyboard back', () => {
    const props = headerProps();
    render(<FlyoutHeader {...props} />);
    const select = screen.getByRole('combobox', { name: 'Filter by folder' });
    select.focus();
    expect(document.activeElement).toBe(select);

    fireEvent.change(select, { target: { value: 'work' } });

    expect(props.onSelectFolder).toHaveBeenCalledExactlyOnceWith('work');
    expect(document.activeElement).not.toBe(select);
  });

  it('keeps focus while Up and Down step through folders, and lets go on Enter', () => {
    const props = headerProps({
      folders: [
        { id: 'work', name: 'Work', icon: null, color: null, is_system: false, item_count: 2 },
        { id: 'home', name: 'Home', icon: null, color: null, is_system: false, item_count: 1 },
      ],
    });
    render(<FlyoutHeader {...props} />);
    const select = screen.getByRole('combobox', { name: 'Filter by folder' });
    select.focus();

    // A closed select on Windows changes value on each arrow step.
    fireEvent.keyDown(select, { key: 'ArrowDown' });
    fireEvent.change(select, { target: { value: 'work' } });
    expect(document.activeElement).toBe(select);
    fireEvent.keyDown(select, { key: 'ArrowDown' });
    fireEvent.change(select, { target: { value: 'home' } });
    expect(document.activeElement).toBe(select);
    expect(props.onSelectFolder).toHaveBeenLastCalledWith('home');

    fireEvent.keyDown(select, { key: 'Enter' });
    expect(document.activeElement).not.toBe(select);

    // A pointer choice after that still hands the keyboard back at once.
    select.focus();
    fireEvent.pointerDown(select);
    fireEvent.change(select, { target: { value: 'work' } });
    expect(document.activeElement).not.toBe(select);
  });

  it('releases focus after Escape closes its popup, and only then', () => {
    vi.useFakeTimers();
    render(<FlyoutHeader {...headerProps()} />);
    const select = screen.getByRole('combobox', { name: 'Filter by folder' });
    select.focus();

    fireEvent.keyDown(select, { key: 'ArrowDown' });
    vi.runAllTimers();
    expect(document.activeElement).toBe(select);

    fireEvent.keyDown(select, { key: 'Escape' });
    // The select handles this Escape itself first.
    expect(document.activeElement).toBe(select);
    vi.runAllTimers();
    expect(document.activeElement).not.toBe(select);
  });
});
