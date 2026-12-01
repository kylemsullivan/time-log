import { describe, expect, it } from 'vitest';
import { createDraft, draftSections, formatDuration, isQuarterHourTime, parseWorkSpans, ticketHours, toMinutes, unaccountedSpans } from '../../src/lib/time-log.js';

describe('time parsing', () => {
  it('converts HH:MM to minutes', () => {
    expect(toMinutes('00:00')).toBe(0);
    expect(toMinutes('08:30')).toBe(510);
  });

  it.each([['09:00', true], ['09:15', true], ['09:10', false], ['24:00', false], ['9:00', false]])('isQuarterHourTime(%s) = %s', (value, expected) => {
    expect(isQuarterHourTime(value)).toBe(expected);
  });

  it('parses comma separated spans', () => {
    expect(parseWorkSpans('09:00-12:00, 13:00-17:30')).toEqual([
      { start: '09:00', end: '12:00', minutes: 180 },
      { start: '13:00', end: '17:30', minutes: 270 },
    ]);
  });

  it('skips non quarter-hour and zero-length spans, and accepts 24:00', () => {
    expect(parseWorkSpans('09:10-10:00 09:00-09:00')).toEqual([]);
    expect(parseWorkSpans('22:00-24:00')).toEqual([{ start: '22:00', end: '24:00', minutes: 120 }]);
  });
});

describe('formatDuration', () => {
  it('shows hours with two decimals', () => {
    expect(formatDuration(90)).toBe('1.50h');
    expect(formatDuration(0)).toBe('0.00h');
  });
});

describe('createDraft', () => {
  const days = [
    { date: '2026-10-19', spans: [{ start: '09:00', end: '12:00', minutes: 180 }, { start: '13:00', end: '14:00', minutes: 60 }] },
    { date: '2026-10-20', spans: [] },
  ];

  it('includes notes, spans and totals', () => {
    const draft = createDraft([{ date: '2026-10-19', content: ' Did a thing \n' }], days);
    expect(draft).toContain('*2026-10-19*\n\nDid a thing');
    expect(draft).toContain('**4.00h worked (09:00-12:00, 13:00-14:00)**');
    expect(draft).toContain('**0.00h worked**');
    expect(draft).toMatch(/## Weekly total\n\n\*\*4.00h\*\*/);
  });

  it('handles an empty week', () => {
    expect(createDraft([], [])).toContain('_No days in this week._');
  });
});

describe('ticketHours', () => {
  const note = [
    '# Tasks', '',
    '- 3 Amigos (15:00–16:00)',
    '- IMAN-8987 (12:00–13:15): IS2 Sync Meeting',
    '- IMAN-8121 (08:30–09:30, 09:45–12:00, 14:45–15:00): Test Permissions',
    '- FAHR-4095 (13:15–14:15)',
    '- IMAN-8121 (16:15–17:30): More',
    '', '# PRs', '', '- IMAN-6859', '    - IMAN-8015',
  ].join('\n');

  it('sums ranges per ticket, ignores non-ticket and range-less lines, and sorts ascending', () => {
    expect(ticketHours(note)).toEqual([
      { ticket: 'FAHR-4095', minutes: 60 },
      { ticket: 'IMAN-8121', minutes: 60 + 135 + 15 + 75 },
      { ticket: 'IMAN-8987', minutes: 75 },
    ]);
  });

  it('handles missing notes', () => { expect(ticketHours(undefined)).toEqual([]); });
});

describe('draftSections', () => {
  it('keeps the worked line out of the note and lists ticket hours', () => {
    const days = [{ date: '2026-11-02', spans: [{ start: '08:00', end: '17:30', minutes: 570 }] }];
    const notes = [{ date: '2026-11-02', content: '# Tasks\n\n- IMAN-1 (09:00–10:00)\n- IMAN-2 (10:00–10:30)\n' }];
    const [day] = draftSections(notes, days).days;
    expect(day.note.startsWith('# Tasks')).toBe(true);
    expect(day.note).not.toContain('worked');
    expect(day.worked).toBe('**9.50h worked (08:00-17:30)**');
    expect(day.workedLabel).toBe('9.50h worked (08:00–17:30)');
    expect(day.tickets).toEqual([{ ticket: 'IMAN-1', minutes: 60 }, { ticket: 'IMAN-2', minutes: 30 }]);
    expect(day.trackedMinutes).toBe(90);
    expect(createDraft(notes, days)).toContain('(10:00–10:30)\n\n**9.50h worked (08:00-17:30)**');
  });
});

describe('unaccountedSpans', () => {
  const note = '- IMAN-1 (08:30–09:30, 09:45–12:00)\n- IMAN-2 (12:00–13:15)\n- Tidy Emails (13:15–14:15)\n- IMAN-3 (14:15–15:00, 16:15–17:30)\n- IMAN-1 (08:00–08:30)';

  it('returns worked time no ticket line covers, in order', () => {
    expect(unaccountedSpans([{ start: '08:00', end: '17:30' }], note)).toEqual([
      { start: '09:30', end: '09:45', minutes: 15 },
      { start: '13:15', end: '14:15', minutes: 60 },
      { start: '15:00', end: '16:15', minutes: 75 },
    ]);
  });

  it('handles split worked spans, ticket time outside them, and no notes', () => {
    const spans = [{ start: '09:00', end: '10:00' }, { start: '13:00', end: '14:00' }];
    expect(unaccountedSpans(spans, '- IMAN-1 (09:30–13:30)')).toEqual([
      { start: '09:00', end: '09:30', minutes: 30 },
      { start: '13:30', end: '14:00', minutes: 30 },
    ]);
    expect(unaccountedSpans(spans)).toEqual([
      { start: '09:00', end: '10:00', minutes: 60 },
      { start: '13:00', end: '14:00', minutes: 60 },
    ]);
  });
});

describe('ticket ranges with typos', () => {
  const note = [
    '- IMAN-8121 (08:30–09:00, 11:00–11:30): A',
    '- IMAN-8906 (11:30–11:45): B',
    '- IMAN-8953 (09:00–09:30, 14:15–16:00. 16:30–17:30): C',
    '- IMAN-8955 (13:45–14:15): D',
    '- IMAN-8987 (09:45–11:00): E',
    '- E*Trade ESPP Registration (16:00–16:30)',
  ].join('\n');

  it('counts every range even when a separator is mistyped', () => {
    expect(ticketHours(note).find((item) => item.ticket === 'IMAN-8953').minutes).toBe(30 + 105 + 60);
    expect(unaccountedSpans([{ start: '08:30', end: '11:45' }, { start: '13:45', end: '17:30' }], note)).toEqual([
      { start: '09:30', end: '09:45', minutes: 15 },
      { start: '16:00', end: '16:30', minutes: 30 },
    ]);
  });
});

describe('ticketHours with repeated or overlapping ranges', () => {
  it('counts duplicated time once per ticket', () => {
    expect(ticketHours('- IMAN-9282 (16:45–18:30, 16:45–18:30): Fix')).toEqual([{ ticket: 'IMAN-9282', minutes: 105 }]);
    expect(ticketHours('- IMAN-1 (09:00–10:00)\n- IMAN-1 (09:30–10:30)')).toEqual([{ ticket: 'IMAN-1', minutes: 90 }]);
    expect(ticketHours('- IMAN-1 (09:00–10:00)\n- IMAN-2 (09:00–10:00)').map((item) => item.minutes)).toEqual([60, 60]);
  });
});
