import { describe, expect, it } from 'vitest';
import { applyToRows, blankSpan, datesWithoutNotes, defaultRows, isValidEdit, sameField, spanMinutes, totalFor } from '../../src/lib/spans.js';

const span = (id, start, end) => ({ id, start, end });

describe('span math', () => {
  it('counts minutes and ignores incomplete spans', () => {
    expect(spanMinutes(span('a', '09:00', '10:30'))).toBe(90);
    expect(spanMinutes(span('a', '09:00', ''))).toBe(0);
    expect(spanMinutes(span('a', '10:00', '09:00'))).toBe(0);
  });

  it('reads an end of 00:00 as midnight at the end of the day', () => {
    expect(spanMinutes(span('a', '22:45', '00:00'))).toBe(75);
    expect(spanMinutes(span('a', '00:00', '01:00'))).toBe(60); // a start of 00:00 is still the start of the day
    expect(totalFor([span('a', '10:15', '11:45'), span('b', '22:45', '00:00')])).toBe(165);
  });

  it('totals a day', () => {
    expect(totalFor([span('a', '09:00', '10:00'), span('b', '11:00', '12:30')])).toBe(150);
    expect(totalFor()).toBe(0);
  });

  it('defaults weekdays to 08:30-17:30 and weekends to empty', () => {
    expect(defaultRows(0)).toMatchObject([{ start: '08:30', end: '17:30' }]);
    expect(defaultRows(4)).toHaveLength(1);
    expect(defaultRows(5)).toEqual([]);
  });

  it('generates unique ids', () => {
    expect(blankSpan().id).not.toBe(blankSpan().id);
  });
});

describe('isValidEdit', () => {
  const rows = [span('a', '08:00', '10:00'), span('b', '11:00', '12:00')];

  it('allows clearing a value', () => { expect(isValidEdit(rows, rows[0], 'end', '')).toBe(true); });
  it('rejects start at or after end', () => { expect(isValidEdit(rows, rows[0], 'start', '10:00')).toBe(false); });
  it('rejects end at or before start', () => { expect(isValidEdit(rows, rows[0], 'end', '08:00')).toBe(false); });
  it('rejects overlap with the previous span', () => { expect(isValidEdit(rows, rows[1], 'start', '09:30')).toBe(false); });
  it('rejects overlap with the next span', () => { expect(isValidEdit(rows, rows[0], 'end', '11:30')).toBe(false); });
  it('accepts a valid change', () => { expect(isValidEdit(rows, rows[0], 'end', '10:45')).toBe(true); });

  it('lets the last span end at midnight, but not one with a span after it', () => {
    expect(isValidEdit(rows, rows[1], 'end', '00:00')).toBe(true);
    expect(isValidEdit(rows, rows[0], 'end', '00:00')).toBe(false);
  });
  it('treats a span that ends at midnight as filling the rest of the day', () => {
    const late = [span('a', '10:15', '11:45'), span('b', '22:45', '00:00')];
    expect(isValidEdit(late, late[1], 'start', '23:45')).toBe(true);
    expect(isValidEdit(late, late[1], 'start', '11:30')).toBe(false); // overlaps the span before it
    const after = [...late, span('c', '', '')];
    expect(isValidEdit(after, after[2], 'start', '23:30')).toBe(false); // nothing fits after midnight
  });
});

describe('applyToRows', () => {
  const base = [span('a', '08:00', '10:00'), span('b', '11:00', '12:00')];

  it('applies and reverts a field edit', () => {
    const action = { kind: 'field', spanId: 'a', side: 'end', previousValue: '10:00', nextValue: '10:30' };
    const forward = applyToRows(base, action, true);
    expect(forward[0].end).toBe('10:30');
    expect(applyToRows(forward, action, false)[0].end).toBe('10:00');
    expect(base[0].end).toBe('10:00'); // input not mutated
  });

  it('inserts and removes', () => {
    const insert = { kind: 'insert', span: span('c', '13:00', ''), index: 2 };
    const added = applyToRows(base, insert, true);
    expect(added.map((s) => s.id)).toEqual(['a', 'b', 'c']);
    expect(applyToRows(added, insert, true)).toHaveLength(3); // idempotent
    expect(applyToRows(added, insert, false).map((s) => s.id)).toEqual(['a', 'b']);

    const remove = { kind: 'remove', span: base[0], index: 0 };
    const removed = applyToRows(base, remove, true);
    expect(removed.map((s) => s.id)).toEqual(['b']);
    expect(applyToRows(removed, remove, false).map((s) => s.id)).toEqual(['a', 'b']);
  });

  it('replaces', () => {
    const action = { kind: 'replace', spanId: 'a', previousSpan: base[0], nextSpan: span('a', '', '') };
    expect(applyToRows(base, action, true)[0]).toEqual(span('a', '', ''));
    expect(applyToRows(applyToRows(base, action, true), action, false)[0]).toEqual(base[0]);
  });

  it('ignores unknown actions', () => { expect(applyToRows(base, { kind: 'nope' }, true)).toEqual(base); });
});

describe('sameField', () => {
  const a = { kind: 'field', date: 'd', spanId: 's', side: 'start' };
  it('matches the same field only', () => {
    expect(sameField(a, { ...a })).toBe(true);
    expect(sameField(a, { ...a, side: 'end' })).toBe(false);
    expect(sameField(a, { ...a, kind: 'insert' })).toBe(false);
  });
});

describe('applyToRows rows action', () => {
  const action = { kind: 'rows', date: '2026-10-19', previousRows: [span('a', '08:00', '18:00')], nextRows: [span('b', '09:00', '12:00'), span('c', '13:00', '17:00')] };
  it('swaps whole days forward and backward', () => {
    expect(applyToRows(action.previousRows, action, true)).toEqual(action.nextRows);
    expect(applyToRows(action.nextRows, action, false)).toEqual(action.previousRows);
  });
});

describe('datesWithoutNotes', () => {
  // Thu 24 (note), Fri 25 placeholder, Sat 26 empty, Sun 27 worked, Mon 28 (note), Tue 29 cleared, Mon Jan 4 placeholder.
  const totals = { '2026-12-24': 120, '2026-12-25': 540, '2026-12-26': 0, '2026-12-27': 60, '2026-12-28': 540, '2026-12-29': 0, '2027-01-04': 540 };
  const notes = ['2026-12-24', '2026-12-28'];

  it('flags weekdays with no note, with or without hours, and weekend days that have hours', () => {
    expect([...datesWithoutNotes(totals, notes, '2026-12-31')]).toEqual(['2026-12-25', '2026-12-27', '2026-12-29']);
  });
  it('leaves out empty weekend days and days that have not happened yet', () => {
    const flagged = datesWithoutNotes(totals, notes, '2026-12-31');
    expect(flagged.has('2026-12-26')).toBe(false); // a Saturday with no hours
    expect(flagged.has('2027-01-04')).toBe(false); // in the future
    expect(datesWithoutNotes(totals, notes, '2027-01-04').has('2027-01-04')).toBe(true);
  });
  it('flags nothing until the notes folder has listed its notes', () => {
    expect(datesWithoutNotes(totals, [], '2026-12-31').size).toBe(0);
  });
});
