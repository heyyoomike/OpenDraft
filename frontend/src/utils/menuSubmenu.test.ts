import { describe, expect, it } from 'vitest';
import { SUBMENU_SEP, isOnOpenTrail, submenuAfterClick } from './menuSubmenu';

const collab = 'Collaboration';
const columns = ['AV Script', 'Columns'].join(SUBMENU_SEP);
const width = [columns, 'Column Width'].join(SUBMENU_SEP);

describe('isOnOpenTrail', () => {
  it('is true for the open submenu and every one above it', () => {
    expect(isOnOpenTrail(width, width)).toBe(true);
    expect(isOnOpenTrail(width, columns)).toBe(true);
    expect(isOnOpenTrail(width, 'AV Script')).toBe(true);
  });

  it('is false with nothing open, and for a label that only starts the same', () => {
    expect(isOnOpenTrail(null, collab)).toBe(false);
    expect(isOnOpenTrail('AV Scripts', 'AV Script')).toBe(false);
  });
});

describe('submenuAfterClick', () => {
  it('keeps open the submenu the mouse opened on its way to the click', () => {
    // Pointing at "Collaboration" opens it; the click that follows used to
    // shut it again, so the first click seemed to do nothing.
    expect(submenuAfterClick(collab, collab, '', true)).toBe(collab);
  });

  it('opens it when hover opened it but something closed it before the click', () => {
    expect(submenuAfterClick(null, collab, '', true)).toBe(collab);
  });

  it('keeps a deeper submenu open when hover opened its row', () => {
    expect(submenuAfterClick(width, columns, 'AV Script', true)).toBe(width);
  });

  it('closes it on a later click, back to the level it opened from', () => {
    expect(submenuAfterClick(collab, collab, '', false)).toBeNull();
    expect(submenuAfterClick(width, columns, 'AV Script', false)).toBe('AV Script');
  });

  it('opens a closed submenu on a click or tap', () => {
    expect(submenuAfterClick(null, collab, '', false)).toBe(collab);
    expect(submenuAfterClick('AV Script', columns, 'AV Script', false)).toBe(columns);
  });
});
