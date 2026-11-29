import { describe, expect, it } from 'vitest';
import { steppedSelection } from './listNavigation';

const clips = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

describe('steppedSelection', () => {
  it('moves one row at a time in the direction of the key', () => {
    expect(steppedSelection(clips, 'a', 'ArrowDown')).toBe('b');
    expect(steppedSelection(clips, 'b', 'ArrowDown')).toBe('c');
    expect(steppedSelection(clips, 'c', 'ArrowUp')).toBe('b');
    expect(steppedSelection(clips, 'b', 'ArrowUp')).toBe('a');
  });

  it('stops at both ends instead of wrapping', () => {
    expect(steppedSelection(clips, 'a', 'ArrowUp')).toBe('a');
    expect(steppedSelection(clips, 'c', 'ArrowDown')).toBe('c');
  });

  it('lands on the first row when nothing usable is selected', () => {
    expect(steppedSelection(clips, null, 'ArrowDown')).toBe('a');
    expect(steppedSelection(clips, null, 'ArrowUp')).toBe('a');
    expect(steppedSelection(clips, 'deleted-since', 'ArrowDown')).toBe('a');
  });

  it('has nothing to select in an empty list', () => {
    expect(steppedSelection([], null, 'ArrowDown')).toBeNull();
    expect(steppedSelection([], 'a', 'ArrowUp')).toBeNull();
  });
});
