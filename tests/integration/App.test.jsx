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

describe('App Jira settings, check and add', () => {
  const monday = mondayOf(localISO(new Date()));
  const TOKEN = 'fake-token-never-real';
  const NOT_SET_UP = { baseUrl: '', email: '', noteZone: '', jiraZone: '', hasToken: false, tokenError: '', canStoreToken: true, keychainItem: 'time-log-jira', defaults: { noteZone: 'America/Detroit', jiraZone: 'America/Chicago' }, ready: false };
  const READY = { ...NOT_SET_UP, baseUrl: 'https://fake-jira.example', email: 'me@example.com', hasToken: true, ready: true };
  const worklog = (ticket, minutes, status, extra = {}) => ({ ticket, minutes, startedTime: '08:30', comment: `Work on ${ticket}`, status, existingSeconds: 0, detail: '', ...extra });
  const CHECKED = {
    status: 'checked', fingerprint: 'f'.repeat(64), site: 'https://fake-jira.example', account: 'Test User', warnings: [], addMinutes: 150,
    counts: { add: 2, added: 0, skip: 1, conflict: 1, failed: 0 },
    days: [{ date: monday, minutes: 240, skipped: [{ line: 6, text: 'Standup (09:30–09:45)' }], worklogs: [worklog('IMAN-1', 90, 'add'), worklog('IMAN-2', 60, 'add'), worklog('IMAN-3', 60, 'skip'), worklog('IMAN-4', 30, 'conflict', { existingSeconds: 3600 })] }],
  };
  const DONE = {
    ...CHECKED, status: 'done', counts: { add: 0, added: 1, skip: 1, conflict: 1, failed: 1 },
    days: [{ ...CHECKED.days[0], worklogs: [worklog('IMAN-1', 90, 'added'), worklog('IMAN-2', 60, 'failed', { detail: 'POST /rest/api/3/issue/IMAN-2/worklog: HTTP 403. Your account is not allowed to do this.' }), CHECKED.days[0].worklogs[2], CHECKED.days[0].worklogs[3]] }],
  };
  const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
  const click = async (name) => { fireEvent.click(screen.getByRole('button', { name })); await flush(); };

  // Opens the Jira window on a bridge that has the Jira methods, as the real preload does.
  async function openJira(jira = {}) {
    window.timeLog = fakeBridge();
    window.timeLog.getNotesDirectory.mockResolvedValue('/vault');
    window.timeLog.readWeekNotes.mockResolvedValue([{ name: `${monday}.md`, path: `/vault/${monday}.md`, date: monday, content: '# Tasks\n- IMAN-1 (08:30–10:00): Work on IMAN-1' }]);
    const progress = [];
    Object.assign(window.timeLog, {
      getJiraSettings: vi.fn().mockResolvedValue(READY),
      saveJiraSettings: vi.fn(async (form) => ({ ok: true, settings: { ...READY, baseUrl: form.baseUrl, email: form.email, noteZone: form.noteZone, jiraZone: form.jiraZone } })),
      removeJiraToken: vi.fn().mockResolvedValue({ ok: true, settings: { ...READY, hasToken: false, ready: false } }),
      testJira: vi.fn().mockResolvedValue({ status: 'connected', name: 'Test User', profileZone: 'America/Chicago', jiraZone: 'America/Chicago' }),
      checkJira: vi.fn().mockResolvedValue(CHECKED),
      addJiraWorklogs: vi.fn().mockResolvedValue(DONE),
      onJiraProgress: vi.fn((callback) => { progress.push(callback); return () => {}; }),
      ...jira,
    });
    render(<App />);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Submit to Jira' }));
    await flush();
    return { dialog: screen.getByRole('dialog'), emit: (item) => act(() => progress.forEach((callback) => callback(item))) };
  }

  it('asks for Jira settings before it offers to check, and saves them without keeping the token in the page', async () => {
    const { dialog } = await openJira({ getJiraSettings: vi.fn().mockResolvedValue(NOT_SET_UP) });
    expect(dialog).toHaveTextContent('Preview: nothing is sent. This is what a run would add.');
    expect(dialog).toHaveTextContent(`npm run jira -- --from ${monday} --to ${shiftDate(monday, 6)}`);
    expect(screen.queryByRole('button', { name: 'Check Against Jira' })).toBeNull();
    expect(dialog.querySelector('.jira-call pre')).toHaveTextContent('GET {JIRA_BASE_URL}/rest/api/3/myself');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Jira Settings', pressed: false }));
    expect(dialog).toHaveTextContent('No token is saved yet.');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Jira site'), { target: { value: 'https://fake-jira.example' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'me@example.com' } });
    fireEvent.change(screen.getByLabelText('API token'), { target: { value: TOKEN } });
    expect(screen.getByLabelText('API token')).toHaveAttribute('type', 'password');
    await click('Save');
    expect(window.timeLog.saveJiraSettings).toHaveBeenCalledWith({ baseUrl: 'https://fake-jira.example', email: 'me@example.com', noteZone: '', jiraZone: '', token: TOKEN });
    expect(screen.getByRole('status')).toHaveTextContent('Saved.');
    expect(screen.getByLabelText('API token')).toHaveValue('');
    expect(dialog).toHaveTextContent('A token is saved.');
    expect(dialog.innerHTML).not.toContain(TOKEN);

    await click('Back to Worklogs');
    expect(screen.getByRole('button', { name: 'Check Against Jira' })).toBeEnabled();
    expect(dialog.querySelector('.jira-call pre')).toHaveTextContent('GET https://fake-jira.example/rest/api/3/myself');
  });

  it('shows what is wrong with the settings, tests the connection and offers the Jira profile time zone', async () => {
    const { dialog } = await openJira({
      saveJiraSettings: vi.fn().mockResolvedValueOnce({ ok: false, errors: { baseUrl: 'The site address must start with https://' } }).mockImplementation(async (form) => ({ ok: true, settings: { ...READY, jiraZone: form.jiraZone } })),
      testJira: vi.fn().mockResolvedValueOnce({ status: 'error', message: 'Could not sign in to Jira. GET /rest/api/3/myself: HTTP 401.' }).mockResolvedValue({ status: 'connected', name: 'Test User', profileZone: 'America/Denver', jiraZone: 'America/Chicago' }),
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Jira Settings' }));
    fireEvent.change(screen.getByLabelText('Jira site'), { target: { value: 'http://fake-jira.example' } });
    await click('Save');
    expect(screen.getByRole('alert')).toHaveTextContent('The site address must start with https://');
    expect(screen.getByLabelText('Jira site')).toHaveAttribute('aria-invalid', 'true');

    fireEvent.change(screen.getByLabelText('Jira site'), { target: { value: READY.baseUrl } });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByLabelText('Jira site')).toHaveAttribute('aria-invalid', 'false');
    await click('Test Connection');
    expect(window.timeLog.saveJiraSettings).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alert')).toHaveTextContent('Could not sign in to Jira.');
    await click('Test Connection');
    expect(screen.getByRole('status')).toHaveTextContent('Connected as Test User. Your Jira profile time zone is America/Denver.');
    await click('Use America/Denver');
    expect(screen.getByLabelText('Jira time zone')).toHaveValue('America/Denver');
    await click('Save');
    expect(window.timeLog.saveJiraSettings).toHaveBeenLastCalledWith(expect.objectContaining({ jiraZone: 'America/Denver', token: '' }));

    await click('Remove Token');
    expect(window.timeLog.removeJiraToken).toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Remove Token' })).toBeNull();
    await click('Back to Worklogs');
    expect(screen.queryByRole('button', { name: 'Check Against Jira' })).toBeNull();
  });

  it('checks against Jira, then adds only after a confirmation, showing each worklog as it lands', async () => {
    let finish;
    const { dialog, emit } = await openJira({ addJiraWorklogs: vi.fn(() => new Promise((resolve) => { finish = resolve; })) });
    expect(dialog).toHaveTextContent('Check Against Jira reads what you have already logged and changes nothing.');
    expect(dialog.querySelectorAll('.jira-status')).toHaveLength(0);

    await click('Check Against Jira');
    expect(window.timeLog.checkJira).toHaveBeenCalledWith({ weekStart: monday });
    expect(dialog).toHaveTextContent('2 to add, 1 already logged, 1 conflicting, 0 failed. Signed in as Test User on https://fake-jira.example.');
    expect([...dialog.querySelectorAll('.jira-status')].map((status) => status.textContent)).toEqual(['To add', 'To add', 'Already logged', 'Jira has 1.00h from you; left alone']);
    expect(dialog).toHaveTextContent('Standup (09:30–09:45)');
    expect(dialog.querySelectorAll('.jira-call')).toHaveLength(0);

    await click('Add 2 Worklogs');
    expect(screen.getByRole('alert')).toHaveTextContent('Add 2 worklogs (2.50h) to https://fake-jira.example as Test User? They cannot be removed from here.');
    expect(window.timeLog.addJiraWorklogs).not.toHaveBeenCalled();
    await click('Cancel');
    expect(window.timeLog.addJiraWorklogs).not.toHaveBeenCalled();

    await click('Add 2 Worklogs');
    await click('Yes, Add 2 Worklogs');
    expect(window.timeLog.addJiraWorklogs).toHaveBeenCalledTimes(1);
    expect(window.timeLog.addJiraWorklogs).toHaveBeenCalledWith({ weekStart: monday, fingerprint: CHECKED.fingerprint });
    expect(dialog).toHaveTextContent('Adding worklogs: 0 of 2 done.');
    expect(screen.getByLabelText('Close')).toBeDisabled();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    emit({ date: monday, ticket: 'IMAN-1', status: 'added' });
    expect(dialog).toHaveTextContent('Adding worklogs: 1 of 2 done.');
    expect([...dialog.querySelectorAll('.jira-status')].map((status) => status.textContent).slice(0, 2)).toEqual(['Added', 'Adding…']);

    await act(async () => { finish(DONE); await vi.advanceTimersByTimeAsync(0); });
    expect(dialog).toHaveTextContent('Done: 1 added, 1 already logged, 1 conflicting, 1 failed. Signed in as Test User on https://fake-jira.example.');
    expect(dialog.querySelector('.jira-status.is-failed')).toHaveTextContent('HTTP 403. Your account is not allowed to do this.');
    expect(within(dialog).queryByRole('button', { name: /^Add / })).toBeNull();
    expect(screen.getByRole('button', { name: 'Check Again' })).toBeEnabled();
    expect(screen.getByLabelText('Close')).toBeEnabled();
  });

  it('shows why a check or an add did not happen, and offers no add when there is nothing to add', async () => {
    const { dialog } = await openJira({
      checkJira: vi.fn()
        .mockResolvedValueOnce({ status: 'note-errors', message: 'Fix the notes first. Nothing was sent to Jira.', errors: [`/vault/${monday}.md:2: IMAN-1 has no usable time`] })
        .mockResolvedValueOnce({ ...CHECKED, counts: { add: 0, added: 0, skip: 4, conflict: 0, failed: 0 }, addMinutes: 0 })
        .mockResolvedValue(CHECKED),
      addJiraWorklogs: vi.fn().mockResolvedValue({ status: 'stale', message: 'The notes or the Jira settings changed since the check, so nothing was added. Check again.' }),
    });
    await click('Check Against Jira');
    expect(screen.getByRole('alert')).toHaveTextContent(`Fix the notes first. Nothing was sent to Jira./vault/${monday}.md:2: IMAN-1 has no usable time`);

    await click('Check Against Jira');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(dialog).toHaveTextContent('0 to add, 4 already logged');
    expect(within(dialog).queryByRole('button', { name: /^Add / })).toBeNull();

    await click('Check Again');
    await click('Add 2 Worklogs');
    await click('Yes, Add 2 Worklogs');
    expect(screen.getByRole('alert')).toHaveTextContent('nothing was added. Check again.');
    expect(screen.getByRole('button', { name: 'Check Against Jira' })).toBeEnabled();
    expect(dialog.querySelectorAll('.jira-status')).toHaveLength(0);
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
