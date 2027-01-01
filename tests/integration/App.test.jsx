import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import App from '../../src/ui/App.jsx';
import { dayLabel, localISO, mondayOf, shiftDate } from '../../src/lib/dates.js';
import { SAVE_DELAY_MS } from '../../src/ui/hooks/useSpanStorage.js';

// An in-memory stand-in for the preload bridge that keeps "disk" across App mounts.
function fakeBridge(initial = {}) {
  const disk = { days: initial };
  return {
    disk,
    getNotesDirectory: vi.fn().mockResolvedValue(null),
    chooseNotesDirectory: vi.fn(),
    listNoteDates: vi.fn().mockResolvedValue([]),
    readWeekNotes: vi.fn().mockResolvedValue([]),
    onHistoryAction: vi.fn(() => () => {}),
    loadSpans: vi.fn(async () => structuredClone(disk.days)),
    saveSpans: vi.fn(async (days) => { disk.days = structuredClone(days); }),
  };
}

const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS + 50); });
const input = (name) => screen.getByLabelText(name);
const setTime = (name, value) => { fireEvent.change(input(name), { target: { value } }); fireEvent.blur(input(name)); };
const mondayDate = () => Object.keys(window.timeLog.disk.days)[0];

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); });

describe('App persistence', () => {
  it('shows weekday placeholders and saves nothing until something is edited', async () => {
    window.timeLog = fakeBridge();
    render(<App />);
    await settle();
    expect(input('Monday Span 1 Start Time')).toHaveValue('08:30');
    expect(input('Monday Span 1 End Time')).toHaveValue('17:30');
    expect(window.timeLog.disk.days).toEqual({});
  });

  it('saves an edit and restores it in a fresh session', async () => {
    window.timeLog = fakeBridge();
    const first = render(<App />);
    await settle();
    setTime('Monday Span 1 Start Time', '09:00');
    setTime('Monday Span 1 End Time', '12:00');
    await settle();

    const saved = window.timeLog.disk.days;
    expect(Object.keys(saved)).toHaveLength(1);
    expect(Object.values(saved)[0]).toEqual([expect.objectContaining({ start: '09:00', end: '12:00' })]);

    first.unmount();
    render(<App />);
    await settle();
    expect(input('Monday Span 1 Start Time')).toHaveValue('09:00');
    expect(input('Monday Span 1 End Time')).toHaveValue('12:00');
    expect(screen.getAllByText('3.00h').length).toBeGreaterThan(0);
  });

  it('persists added and cleared spans', async () => {
    window.timeLog = fakeBridge();
    render(<App />);
    await settle();
    fireEvent.click(screen.getByLabelText('Add Monday Span'));
    await settle();
    expect(window.timeLog.disk.days[mondayDate()]).toHaveLength(2);

    fireEvent.click(screen.getByLabelText('Delete Monday Span 2'));
    fireEvent.click(screen.getByLabelText('Delete Monday Span 1'));
    await settle();
    expect(window.timeLog.disk.days[mondayDate()]).toEqual([expect.objectContaining({ start: '', end: '' })]);
  });

  it('does not save over existing data when loading fails', async () => {
    window.timeLog = fakeBridge({ '2026-01-05': [{ id: 'x', start: '09:00', end: '10:00' }] });
    window.timeLog.loadSpans.mockRejectedValue(new Error('locked'));
    render(<App />);
    await settle();
    setTime('Monday Span 1 End Time', '12:00');
    await settle();
    expect(screen.getByRole('alert')).toHaveTextContent('Could not load saved hours: locked');
    expect(window.timeLog.saveSpans).not.toHaveBeenCalled();
    expect(window.timeLog.disk.days).toHaveProperty('2026-01-05');
  });

  it('shows a save error without losing the on-screen edit', async () => {
    window.timeLog = fakeBridge();
    window.timeLog.saveSpans.mockRejectedValue(new Error('disk full'));
    render(<App />);
    await settle();
    setTime('Monday Span 1 End Time', '12:00');
    await settle();
    expect(screen.getByRole('alert')).toHaveTextContent('Could not save hours: disk full');
    expect(input('Monday Span 1 End Time')).toHaveValue('12:00');
  });

  it('works without the Electron bridge', async () => {
    render(<App />);
    await settle();
    setTime('Monday Span 1 End Time', '12:00');
    expect(input('Monday Span 1 End Time')).toHaveValue('12:00');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('App editing', () => {
  it('rejects overlapping edits and supports undo from the keyboard bridge', async () => {
    window.timeLog = fakeBridge();
    let onHistory;
    window.timeLog.onHistoryAction.mockImplementation((cb) => { onHistory = cb; return () => {}; });
    render(<App />);
    await settle();

    setTime('Monday Span 1 End Time', '07:00'); // before start -> ignored
    expect(input('Monday Span 1 End Time')).toHaveValue('17:30');

    setTime('Monday Span 1 End Time', '12:00');
    expect(input('Monday Span 1 End Time')).toHaveValue('12:00');
    act(() => onHistory('undo'));
    expect(input('Monday Span 1 End Time')).toHaveValue('17:30');
    act(() => onHistory('redo'));
    expect(input('Monday Span 1 End Time')).toHaveValue('12:00');
  });
});

describe('App typed time entry', () => {
  const type = (name, text) => { fireEvent.change(input(name), { target: { value: text } }); };

  it('normalizes shorthand on blur', async () => {
    window.timeLog = fakeBridge();
    render(<App />);
    await settle();
    type('Monday Span 1 Start Time', '9');
    fireEvent.blur(input('Monday Span 1 Start Time'));
    type('Monday Span 1 End Time', '5p');
    fireEvent.keyDown(input('Monday Span 1 End Time'), { key: 'Enter' });
    fireEvent.blur(input('Monday Span 1 End Time'));
    expect(input('Monday Span 1 Start Time')).toHaveValue('09:00');
    expect(input('Monday Span 1 End Time')).toHaveValue('17:00');
    expect(screen.getAllByText('8.00h').length).toBeGreaterThan(0);
  });

  it('lets a span end at midnight, typed or picked from the list', async () => {
    window.timeLog = fakeBridge();
    render(<App />);
    await settle();
    const endOptions = () => within(screen.getByRole('listbox', { name: 'Monday Span 1 End Time Options' })).getAllByRole('option');
    setTime('Monday Span 1 End Time', '24:00');
    expect(input('Monday Span 1 End Time')).toHaveValue('00:00');
    setTime('Monday Span 1 Start Time', '22:45');
    expect(input('Monday Span 1 Start Time')).toHaveValue('22:45');
    expect(screen.getAllByText('1.25h').length).toBeGreaterThan(0);

    // The end list finishes with midnight and shows the length to it; the first slot of the day is not offered.
    fireEvent.focus(input('Monday Span 1 End Time'));
    const options = endOptions();
    expect(options.at(-1)).toHaveTextContent('00:001.25h');
    expect(options.at(-1)).toHaveAttribute('aria-selected', 'true');
    expect(options[0]).toHaveTextContent('23:000.25h');

    setTime('Monday Span 1 End Time', '23:00');
    expect(input('Monday Span 1 End Time')).toHaveValue('23:00');
    fireEvent.focus(input('Monday Span 1 End Time'));
    fireEvent.click(endOptions().at(-1));
    expect(input('Monday Span 1 End Time')).toHaveValue('00:00');
    await settle();
    expect(window.timeLog.disk.days[mondayDate()].map(({ start, end }) => `${start}-${end}`)).toEqual(['22:45-00:00']);

    // A second span cannot start after one that runs to midnight.
    fireEvent.click(screen.getByLabelText('Add Monday Span'));
    expect(input('Monday Span 2 Start Time')).toHaveValue('');
    fireEvent.focus(input('Monday Span 2 Start Time'));
    expect(screen.getByText('No times available')).toBeInTheDocument();
  });

  it('still reads 00:00 in a start field as the start of the day', async () => {
    window.timeLog = fakeBridge();
    render(<App />);
    await settle();
    setTime('Monday Span 1 Start Time', '0');
    expect(input('Monday Span 1 Start Time')).toHaveValue('00:00');
    expect(screen.getAllByText('17.50h').length).toBeGreaterThan(0);
    setTime('Monday Span 1 Start Time', '24:00'); // not a start time
    expect(input('Monday Span 1 Start Time')).toHaveValue('00:00');
  });

  it('keeps showing what you typed until you leave the field, then reverts invalid text', async () => {
    render(<App />);
    await settle();
    type('Monday Span 1 End Time', 'nope');
    expect(input('Monday Span 1 End Time')).toHaveValue('nope');
    fireEvent.blur(input('Monday Span 1 End Time'));
    expect(input('Monday Span 1 End Time')).toHaveValue('17:30');
  });

  it('reverts on Escape and when the edit would overlap', async () => {
    render(<App />);
    await settle();
    type('Monday Span 1 End Time', '12');
    fireEvent.keyDown(input('Monday Span 1 End Time'), { key: 'Escape' });
    fireEvent.blur(input('Monday Span 1 End Time'));
    expect(input('Monday Span 1 End Time')).toHaveValue('17:30');
    setTime('Monday Span 1 End Time', '7'); // before the 08:30 start
    expect(input('Monday Span 1 End Time')).toHaveValue('17:30');
  });
});

describe('App history sidebar', () => {
  it('collapses, remembers the choice, and expands again', async () => {
    localStorage.clear();
    const first = render(<App />);
    await settle();
    expect(screen.getByText('Changes (0)')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Hide Changes'));
    expect(screen.queryByText('Changes (0)')).toBeNull();
    expect(localStorage.getItem('time-log.historyOpen')).toBe('false');
    first.unmount();

    render(<App />);
    await settle();
    expect(screen.queryByText('Changes (0)')).toBeNull();
    fireEvent.click(screen.getByLabelText('Show Changes'));
    expect(screen.getByText('Changes (0)')).toBeInTheDocument();
    localStorage.clear();
  });
});

describe('App sidebar day navigation', () => {
  it('scrolls to, highlights and focuses the clicked day', async () => {
    vi.useFakeTimers();
    window.timeLog = fakeBridge();
    const wednesday = shiftDate(mondayOf(localISO(new Date())), 2);
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    render(<App />);
    await settle();
    fireEvent.click(screen.getByTitle(`Go To ${dayLabel(wednesday)}`));
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    const row = document.getElementById(`hours-${wednesday}`);
    expect(row).toHaveClass('highlighted');
    expect(row.querySelector('input')).toHaveFocus();
    expect(window.HTMLElement.prototype.scrollIntoView).toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(row).not.toHaveClass('highlighted');
  });
});

describe('App import and export', () => {
  it('exports edited days in the chosen format', async () => {
    window.timeLog = fakeBridge();
    window.timeLog.exportFile = vi.fn().mockResolvedValue({ path: '/tmp/time-log.md' });
    render(<App />);
    await settle();
    setTime('Monday Span 1 Start Time', '9');
    setTime('Monday Span 1 End Time', '12');
    fireEvent.change(screen.getByLabelText('Export Format'), { target: { value: 'md' } });
    fireEvent.click(screen.getByTitle('Export Hours'));
    await act(async () => {});
    const [file] = window.timeLog.exportFile.mock.calls[0];
    expect(file).toMatchObject({ defaultName: 'time-log.md', extension: 'md' });
    expect(file.content).toMatch(/\| \d{4}-\d{2}-\d{2} \| 09:00 \| 12:00 \| 3\.00 \|/);
    expect(screen.getByRole('status')).toHaveTextContent('Exported to /tmp/time-log.md');
  });

  it('imports a CSV as undoable, persisted changes', async () => {
    window.timeLog = fakeBridge();
    window.timeLog.importFile = vi.fn().mockResolvedValue({ name: 'hours.csv', content: 'date,start,end\n2026-01-05,09:00,12:00\n2026-01-05,13:00,17:00\n' });
    render(<App />);
    await settle();
    fireEvent.click(screen.getByLabelText('Choose Week'));
    fireEvent.change(screen.getByLabelText('Choose Week'), { target: { value: '2026-01-05' } });
    await settle();
    fireEvent.click(screen.getByTitle(/Import Hours/));
    await act(async () => {});
    await settle();
    expect(screen.getByRole('status')).toHaveTextContent('Imported 2 spans across 1 day from hours.csv');
    expect(input('Monday Span 1 End Time')).toHaveValue('12:00');
    expect(input('Monday Span 2 Start Time')).toHaveValue('13:00');
    expect(window.timeLog.disk.days['2026-01-05']).toHaveLength(2);

    fireEvent.click(screen.getByLabelText('Undo'));
    expect(input('Monday Span 1 End Time')).toHaveValue('17:30');
  });

  it('reports unreadable imports and ignores a cancelled picker', async () => {
    window.timeLog = fakeBridge();
    window.timeLog.importFile = vi.fn().mockResolvedValueOnce({ name: 'bad.csv', content: 'nothing here' }).mockResolvedValueOnce(null);
    render(<App />);
    await settle();
    fireEvent.click(screen.getByTitle(/Import Hours/));
    await act(async () => {});
    expect(screen.getByRole('alert')).toHaveTextContent('No time spans found');
    fireEvent.click(screen.getByTitle(/Import Hours/));
    await act(async () => {});
    expect(screen.getByRole('alert')).toHaveTextContent('No time spans found'); // unchanged by the cancel
  });

  it('explains when the desktop bridge is missing', async () => {
    render(<App />);
    await settle();
    fireEvent.click(screen.getByTitle('Export Hours'));
    await act(async () => {});
    expect(screen.getByRole('alert')).toHaveTextContent('Exporting needs the desktop app');
  });
});

describe('App time picker list', () => {
  const option = (name, time) => screen.getByRole('option', { name: new RegExp(`^${time}`) , hidden: false, ...{} });

  it('opens on focus and commits a clicked 15-minute slot', async () => {
    window.timeLog = fakeBridge();
    render(<App />);
    await settle();
    fireEvent.focus(input('Monday Span 1 End Time'));
    fireEvent.click(option('end', '16:45'));
    expect(input('Monday Span 1 End Time')).toHaveValue('16:45');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('limits end slots to after the start and shows the span length', async () => {
    window.timeLog = fakeBridge();
    render(<App />);
    await settle();
    fireEvent.focus(input('Monday Span 1 End Time'));
    expect(screen.queryByRole('option', { name: /^08:30/ })).toBeNull();
    expect(screen.getByRole('option', { name: /^08:45/ })).toHaveTextContent('0.25h');
    expect(screen.getByRole('option', { name: /^17:30/ })).toHaveTextContent('9.00h');
  });

  it('picks with the arrow keys and Enter, and flags invalid text', async () => {
    window.timeLog = fakeBridge();
    render(<App />);
    await settle();
    const end = input('Monday Span 1 End Time');
    fireEvent.focus(end);
    fireEvent.keyDown(end, { key: 'ArrowUp' });
    fireEvent.keyDown(end, { key: 'ArrowUp' });
    fireEvent.keyDown(end, { key: 'Enter' });
    expect(end).toHaveValue('17:00');
    fireEvent.change(end, { target: { value: 'nope' } });
    expect(end).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent('Not a time');
    fireEvent.change(end, { target: { value: '7' } });
    expect(screen.getByRole('alert')).toHaveTextContent('Must be 08:31 or later');
  });
});

describe('App tracked total', () => {
  it('shows a TRACKED stat in the review heading', async () => {
    window.timeLog = fakeBridge();
    render(<App />);
    await settle();
    expect(screen.getByText('TRACKED')).toBeInTheDocument();
    expect(screen.getByText('TRACKED').nextSibling).toHaveTextContent('0.00h');
  });
});

describe('App Jira preview', () => {
  const monday = mondayOf(localISO(new Date()));
  const weekNotes = (lines) => [{ name: `${monday}.md`, path: `/vault/${monday}.md`, date: monday, content: ['# Tasks', '', ...lines, '', '# PRs'].join('\n') }];
  const SAMPLE = ['- IMAN-9500 (00:00–01:00, 08:30–09:00): Analyze `code`, Video Tutorials', '- Standup (09:30–09:45)', '-'];

  async function openModal(lines) {
    window.timeLog = fakeBridge();
    window.timeLog.getNotesDirectory.mockResolvedValue('/vault');
    window.timeLog.readWeekNotes.mockResolvedValue(weekNotes(lines));
    render(<App />);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Submit to Jira' }));
    return screen.getByRole('dialog');
  }

  it('lists the calls for the week without sending anything', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const dialog = await openModal(SAMPLE);
    expect(dialog).toHaveTextContent('Preview only. Nothing is sent to Jira from this window.');
    expect(dialog).toHaveTextContent(`npm run jira -- --from ${monday} --to ${shiftDate(monday, 6)}`);
    expect(screen.getByLabelText(`Worklogs for ${monday}`)).toHaveTextContent(/IMAN-9500.*1\.50h.*from 08:30.*Not a ticket.*Standup \(09:30–09:45\)/);
    expect(dialog).toHaveTextContent('3 calls');

    const calls = [...dialog.querySelectorAll('.jira-call pre')].map((pre) => pre.textContent);
    expect(calls.map((text) => text.split('\n')[0].split('?')[0])).toEqual([
      'GET {JIRA_BASE_URL}/rest/api/3/myself',
      'GET {JIRA_BASE_URL}/rest/api/3/issue/IMAN-9500/worklog',
      'POST {JIRA_BASE_URL}/rest/api/3/issue/IMAN-9500/worklog',
    ]);
    expect(calls.every((text) => text.includes('Authorization: Basic <redacted>'))).toBe(true);
    const body = JSON.parse(calls[2].slice(calls[2].indexOf('\n\n')));
    expect(body.timeSpentSeconds).toBe(5400);
    expect(body.started).toMatch(new RegExp(`^${monday}T08:30:00\\.000-0[45]00$`));
    expect(body.comment.content[0].content).toEqual([{ type: 'text', text: 'Analyze ' }, { type: 'text', text: 'code', marks: [{ type: 'code' }] }, { type: 'text', text: ', Video Tutorials' }]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('copies one call or all of them, and closes on Escape', async () => {
    const writeText = vi.fn();
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const dialog = await openModal(SAMPLE);
    fireEvent.click(screen.getByLabelText(`Copy ${monday} IMAN-9500: add worklog`));
    expect(writeText.mock.calls[0][0]).toMatch(/^POST \{JIRA_BASE_URL\}\/rest\/api\/3\/issue\/IMAN-9500\/worklog\n/);
    fireEvent.click(screen.getByRole('button', { name: 'Copy All' }));
    expect(writeText.mock.calls[1][0].match(/^# /gm)).toHaveLength(3);
    expect(dialog).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows note problems instead of calls', async () => {
    const dialog = await openModal(['- IMAN-22 (17:15–?)', '- IMAN-1 (09:00–10:00): Fine']);
    expect(screen.getByRole('alert')).toHaveTextContent('Fix this line first.');
    expect(screen.getByRole('alert')).toHaveTextContent(`/vault/${monday}.md:3: IMAN-22 has no usable time`);
    expect(dialog.querySelectorAll('.jira-call')).toHaveLength(0);
    expect(dialog).not.toHaveTextContent(/\d+ calls/);
  });

  it('says so when the week has no ticket time', async () => {
    const dialog = await openModal(['- Standup (09:30–09:45)']);
    expect(dialog).toHaveTextContent("No ticket lines with time in this week's notes.");
    expect(dialog).toHaveTextContent('Not a ticket');
    expect(dialog.querySelectorAll('.jira-call')).toHaveLength(0);
    fireEvent.click(screen.getByLabelText('Close'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('App days without a note', () => {
  const lastMonday = shiftDate(mondayOf(localISO(new Date())), -7);
  const openLastWeek = async () => { fireEvent.click(document.querySelector('.week-arrow')); await settle(); };
  const flags = () => screen.queryAllByText('No note');

  it('flags past weekdays with no daily note, and weekend days with hours and no note', async () => {
    window.timeLog = fakeBridge({ [shiftDate(lastMonday, 5)]: [{ id: 'sat', start: '10:00', end: '11:00' }] });
    window.timeLog.getNotesDirectory.mockResolvedValue('/vault');
    window.timeLog.listNoteDates.mockResolvedValue([lastMonday]);
    render(<App />);
    await settle();
    await openLastWeek();

    // Monday has a note. Tuesday to Friday show placeholder hours, Saturday has entered hours, Sunday has none.
    expect(flags()).toHaveLength(5);
    const row = (offset) => document.getElementById(`hours-${shiftDate(lastMonday, offset)}`);
    expect(within(row(0)).queryByText('No note')).toBeNull();
    expect(within(row(1)).getByText('No note')).toHaveAttribute('title', expect.stringMatching(/placeholder hours\. A holiday\?/));
    expect(within(row(5)).getByText('No note')).toHaveAttribute('title', 'No daily note for Saturday.');
    expect(within(row(6)).queryByText('No note')).toBeNull();
    expect(screen.getByTitle(`Go To ${dayLabel(shiftDate(lastMonday, 1))} (No Daily Note)`)).toHaveTextContent('no note9.00h');

    // A cleared weekday keeps its flag (it still has no note), but the warning about placeholder hours goes.
    fireEvent.click(screen.getByLabelText('Delete Tuesday Span 1'));
    expect(within(row(1)).getByText('No note')).toHaveAttribute('title', 'No daily note for Tuesday. A holiday?');
    expect(flags()).toHaveLength(5);
  });

  it('flags nothing when no notes folder is set', async () => {
    window.timeLog = fakeBridge();
    render(<App />);
    await settle();
    await openLastWeek();
    expect(flags()).toHaveLength(0);
  });
});
