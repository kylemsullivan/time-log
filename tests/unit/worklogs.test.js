import { describe, expect, it } from 'vitest';
import {
  addWorklogRequest, commentToAdf, formatError, formatRequest, listWorklogsRequest, matchingSeconds, myselfRequest,
  parseTasks, plannedCalls, planNotes, reconcile, requestUrl,
} from '../../src/lib/worklogs.js';

const note = (date, lines, extra = {}) => ({ date, name: `${date}.md`, content: ['# Tasks', '', ...lines, '', '# PRs', '', '- IMAN-1 (09:00–10:00): not a task'].join('\n'), ...extra });
const SAMPLE = [
  '- IMAN-9500 (00:00–01:00, 08:30–09:00): Analyze & Summarize Code, Video Tutorials',
  '- Standup (09:30–09:45)',
  '-',
];
const planOne = (date, lines, zones) => planNotes([note(date, lines)], zones);
const onlyError = (lines, date = '2026-12-15') => {
  const plan = planOne(date, lines);
  expect(plan.worklogs).toEqual([]);
  expect(plan.errors).toHaveLength(1);
  return plan.errors[0];
};

describe('the sample note', () => {
  const plan = planOne('2026-12-15', SAMPLE);

  it('makes one 90-minute worklog that starts at 08:30, not 00:00', () => {
    expect(plan.errors).toEqual([]);
    expect(plan.worklogs).toEqual([{
      date: '2026-12-15',
      ticket: 'IMAN-9500',
      minutes: 90,
      timeSpentSeconds: 5400,
      blocks: [{ start: '00:00', end: '01:00', minutes: 60 }, { start: '08:30', end: '09:00', minutes: 30 }],
      comment: 'Analyze & Summarize Code, Video Tutorials',
      started: '2026-12-15T08:30:00.000-0500',
      startedTime: '08:30',
      warnings: [],
    }]);
  });

  it('reports Standup as skipped and ignores the bare bullet and other sections', () => {
    expect(plan.days).toHaveLength(1);
    expect(plan.days[0].skipped).toEqual([{ line: 4, text: 'Standup (09:30–09:45)' }]);
    expect(plan.days[0].minutes).toBe(90);
  });
});

describe('parsing the Tasks section', () => {
  it('reads CRLF files and files that start with a byte-order mark', () => {
    const content = `\uFEFF${['# Tasks', ...SAMPLE, '# Notes', 'free text'].join('\r\n')}`;
    const { entries, skipped, errors } = parseTasks(content);
    expect(errors).toEqual([]);
    expect(entries.map((entry) => [entry.ticket, entry.description])).toEqual([['IMAN-9500', 'Analyze & Summarize Code, Video Tutorials']]);
    expect(skipped).toEqual([{ line: 3, text: 'Standup (09:30–09:45)' }]);
  });

  it('stops at the next heading and ignores notes with no Tasks section', () => {
    expect(parseTasks('# Tasks\n- IMAN-1 (09:00–09:15): A\n## Later\n- IMAN-2 (10:00–10:15): B').entries.map((entry) => entry.ticket)).toEqual(['IMAN-1']);
    expect(parseTasks('- IMAN-1 (09:00–09:15): A')).toEqual({ entries: [], skipped: [], errors: [] });
  });

  it('accepts a hyphen as well as an en dash, and an end written as 24:00', () => {
    const { entries } = parseTasks('# Tasks\n- iman-7 (09:00-09:30, 23:00–24:00): Mixed');
    expect(entries[0].ticket).toBe('IMAN-7');
    expect(entries[0].blocks.map((block) => block.minutes)).toEqual([30, 60]);
  });

  it('reports indented sub-bullets and plain lines as skipped, not as worklogs', () => {
    const { entries, skipped, errors } = parseTasks('# Tasks\n- Daily Scrum (10:00–10:15)\n\t- IMAN-26: Sub Task\nloose text');
    expect(entries).toEqual([]);
    expect(errors).toEqual([]);
    expect(skipped.map((item) => item.text)).toEqual(['Daily Scrum (10:00–10:15)', 'IMAN-26: Sub Task', 'loose text']);
  });
});

describe('blocks', () => {
  it('treats a block that ends at 00:00 as running to midnight', () => {
    const [worklog] = planOne('2026-12-14', ['- IMAN-9500 (22:45–00:00): Analyze & Summarize Code']).worklogs;
    expect(worklog.minutes).toBe(75);
    expect(worklog.started).toBe('2026-12-14T22:45:00.000-0500');
  });

  it('treats an end before the start as past midnight', () => {
    expect(planOne('2026-12-14', ['- IMAN-1 (23:30–00:15): Late']).worklogs[0].minutes).toBe(45);
  });

  it('sums split blocks on one line', () => {
    const [worklog] = planOne('2026-12-18', ['- IMAN-27 (11:30–11:45, 12:45–13:15, 14:00–14:30): Split Work']).worklogs;
    expect(worklog.minutes).toBe(75);
    expect(worklog.timeSpentSeconds).toBe(4500);
    expect(worklog.startedTime).toBe('11:30');
  });

  it('merges repeated ticket lines into one worklog and joins the distinct descriptions', () => {
    const plan = planOne('2026-12-18', [
      '- IMAN-8121 (14:00–14:30): Test Permissions',
      '- PW-8 (12:00–12:15): Second Project',
      '- IMAN-8121 (08:30–09:30): Review PR',
      '- IMAN-8121 (16:15–17:30): Test Permissions',
    ]);
    expect(plan.worklogs.map((worklog) => worklog.ticket)).toEqual(['IMAN-8121', 'PW-8']);
    expect(plan.worklogs[0]).toMatchObject({ minutes: 30 + 60 + 75, comment: 'Test Permissions; Review PR', startedTime: '08:30' });
    expect(plan.worklogs[0].blocks.map((block) => block.start)).toEqual(['08:30', '14:00', '16:15']);
  });
});

describe('time zones', () => {
  it('uses the standard-time offset in winter and the daylight offset in summer', () => {
    expect(planOne('2026-01-15', ['- IMAN-1 (09:00–10:00): A']).worklogs[0].started).toBe('2026-01-15T09:00:00.000-0500');
    expect(planOne('2026-07-15', ['- IMAN-1 (09:00–10:00): A']).worklogs[0].started).toBe('2026-07-15T09:00:00.000-0400');
  });

  it('gets both sides of a daylight saving change right', () => {
    // Clocks go forward at 02:00 on 2026-03-08 and back at 02:00 on 2026-11-01 in America/Detroit.
    expect(planOne('2026-03-08', ['- IMAN-1 (01:00–01:30, 09:00–10:00): A']).worklogs[0].started).toBe('2026-03-08T01:00:00.000-0500');
    expect(planOne('2026-03-08', ['- IMAN-1 (09:00–10:00): A']).worklogs[0].started).toBe('2026-03-08T09:00:00.000-0400');
    expect(planOne('2026-11-01', ['- IMAN-1 (09:00–10:00): A']).worklogs[0].started).toBe('2026-11-01T09:00:00.000-0500');
  });

  it('honours other zones', () => {
    const [worklog] = planOne('2026-12-15', SAMPLE, { noteZone: 'America/Chicago', jiraZone: 'America/Chicago' }).worklogs;
    expect(worklog.started).toBe('2026-12-15T00:00:00.000-0600');
    expect(() => planOne('2026-12-15', SAMPLE, { noteZone: 'Mars/Olympus' })).toThrow('Unknown time zone "Mars/Olympus"');
  });

  it('warns when no block falls on the note date in the Jira zone, and uses the earliest block', () => {
    const plan = planOne('2026-12-15', ['- IMAN-9500 (00:00–00:45): Late night']);
    expect(plan.errors).toEqual([]);
    expect(plan.worklogs[0].started).toBe('2026-12-15T00:00:00.000-0500');
    expect(plan.warnings).toEqual(['2026-12-15 IMAN-9500: no block falls on 2026-12-15 in America/Chicago. Using 00:00, which Jira will show on 2026-12-14.']);
  });

  it('rejects a time that the clock change skips', () => {
    expect(onlyError(['- IMAN-1 (02:30–03:30): A'], '2026-03-08').message).toBe('IMAN-1 uses 02:30, which does not exist on 2026-03-08 in America/Detroit');
  });
});

describe('errors that stop the run', () => {
  it.each([
    ['no parentheses', '- IMAN-1: Did a thing', 'IMAN-1 has no usable time'],
    ['words, not times', '- IMAN-1 (Middleware): Verify', 'IMAN-1 has no usable time'],
    ['an open end', '- IMAN-22 (17:15–?)', 'IMAN-22 has no usable time'],
    ['a space after the dash', '- IMAN-29 (10:30– 14:00, 15:00–18:00): A', 'IMAN-29 has no usable time'],
    ['a space before the bracket', '- IMAN-30 (17:30–17:45 ): Fix Typo', 'IMAN-30 has no usable time'],
    ['a period for a comma', '- IMAN-29 (10:30–14:00. 14:30–14:45): Review', 'IMAN-29 has no usable time'],
    ['no space after the comma', '- IMAN-1 (09:00–09:30,10:00–10:30): A', 'IMAN-1 has no usable time'],
    ['two spaces after the comma', '- IMAN-1 (09:00–09:30,  10:00–10:30): A', 'IMAN-1 has no usable time'],
    ['a time past 23:59', '- IMAN-1 (25:00–26:00): A', 'IMAN-1 has a time that does not exist (25:00–26:00)'],
    ['a start off the quarter hour', '- IMAN-1 (09:10–10:00): A', 'IMAN-1 has a block that is not a multiple of 15 minutes (09:10–10:00)'],
    ['an end off the quarter hour', '- IMAN-1 (09:00–09:20): A', 'IMAN-1 has a block that is not a multiple of 15 minutes (09:00–09:20)'],
    ['the same start and end', '- IMAN-1 (09:00–09:00): A', 'IMAN-1 has a block that starts and ends at the same time (09:00–09:00)'],
    ['no description', '- IMAN-23 (16:00–17:30)', 'IMAN-23 is missing a description'],
    ['a colon with nothing after it', '- IMAN-25 (13:30–14:00): ', 'IMAN-25 is missing a description'],
    ['a description with no colon', '- IMAN-28 (10:00–14:00) Text', 'IMAN-28 is missing a description'],
  ])('%s', (_name, line, message) => {
    const error = onlyError([line]);
    expect(error.message).toContain(message);
    expect(error).toMatchObject({ date: '2026-12-15', file: '2026-12-15.md', line: 3, text: line.trim() });
  });

  it('rejects overlapping blocks on one ticket', () => {
    expect(onlyError(['- IMAN-1 (09:00–10:00, 09:30–10:30): A']).message).toBe('IMAN-1 09:30–10:30 overlaps IMAN-1 09:00–10:00');
  });

  it('rejects the same block written twice', () => {
    expect(onlyError(['- IMAN-9282 (16:45–18:30, 16:45–18:30): Fix']).message).toBe('IMAN-9282 16:45–18:30 overlaps IMAN-9282 16:45–18:30');
  });

  it('rejects overlapping blocks on different tickets, naming the later line', () => {
    const error = onlyError(['- IMAN-1 (09:00–10:00): A', '- IMAN-2 (09:45–10:15): B']);
    expect(error).toMatchObject({ message: 'IMAN-2 09:45–10:15 overlaps IMAN-1 09:00–10:00', line: 4 });
  });

  it('allows blocks that touch, and a meeting line that overlaps a ticket', () => {
    const plan = planOne('2026-12-15', ['- IMAN-1 (09:00–10:00): A', '- IMAN-2 (10:00–10:15): B', '- Standup (09:30–09:45)']);
    expect(plan.errors).toEqual([]);
    expect(plan.worklogs).toHaveLength(2);
  });

  it('rejects two files for one date and plans neither', () => {
    const plan = planNotes([
      note('2026-12-15', SAMPLE, { path: '/vault/2026/12/2026-12-15.md' }),
      note('2026-12-15', SAMPLE, { path: '/vault/old/2026-12-15.md' }),
      note('2026-12-16', ['- IMAN-1 (09:00–10:00): A']),
    ]);
    expect(plan.errors).toHaveLength(1);
    expect(plan.errors[0].message).toBe('2026-12-15 has 2 files (/vault/2026/12/2026-12-15.md, /vault/old/2026-12-15.md). Keep one.');
    expect(plan.days.map((day) => day.date)).toEqual(['2026-12-16']);
  });

  it('collects every error across a day and across days', () => {
    const plan = planNotes([
      note('2026-12-15', ['- IMAN-1 (09:00–10:00)', '- IMAN-2 (11:00–?): B', '- IMAN-3 (13:00–14:00): fine']),
      note('2026-12-16', ['- IMAN-4: untimed']),
    ]);
    expect(plan.errors.map((error) => `${error.date}:${error.line}`)).toEqual(['2026-12-15:3', '2026-12-15:4', '2026-12-16:3']);
    expect(plan.worklogs).toEqual([]);
  });

  it('ignores files that are not named exactly YYYY-MM-DD.md', () => {
    const plan = planNotes([note('2026-12-15', SAMPLE), { date: '2026-12-15', name: '2026-12-15 copy.md', content: '# Tasks\n- IMAN-1: x' }]);
    expect(plan.errors).toEqual([]);
    expect(plan.worklogs).toHaveLength(1);
  });

  it('formats an error with its file, line and text', () => {
    expect(formatError({ file: '/vault/2026-12-30.md', line: 3, message: 'IMAN-1 is missing a description', text: '- IMAN-1 (09:00–10:00)' }))
      .toBe('/vault/2026-12-30.md:3: IMAN-1 is missing a description\n    - IMAN-1 (09:00–10:00)');
    expect(formatError({ file: 'a.md', line: 0, message: 'two files', text: '' })).toBe('a.md: two files');
  });
});

describe('the comment', () => {
  it('becomes one ADF paragraph', () => {
    expect(commentToAdf('Review PR')).toEqual({ version: 1, type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Review PR' }] }] });
  });

  it('keeps backtick spans as inline code and leaves a stray backtick alone', () => {
    expect(commentToAdf('Update Docs (`api-service`, PR 12)').content[0].content).toEqual([
      { type: 'text', text: 'Update Docs (' },
      { type: 'text', text: 'api-service', marks: [{ type: 'code' }] },
      { type: 'text', text: ', PR 12)' },
    ]);
    expect(commentToAdf('`DATETIME` -> `TIMESTAMP`').content[0].content).toEqual([
      { type: 'text', text: 'DATETIME', marks: [{ type: 'code' }] },
      { type: 'text', text: ' -> ' },
      { type: 'text', text: 'TIMESTAMP', marks: [{ type: 'code' }] },
    ]);
    expect(commentToAdf('odd ` tick').content[0].content).toEqual([{ type: 'text', text: 'odd ` tick' }]);
  });
});

describe('requests', () => {
  const [worklog] = planOne('2026-12-15', SAMPLE).worklogs;

  it('builds the three calls', () => {
    expect(myselfRequest()).toEqual({ method: 'GET', path: '/rest/api/3/myself', headers: { Accept: 'application/json' } });
    expect(listWorklogsRequest(worklog, { startAt: 50 })).toEqual({
      method: 'GET',
      path: '/rest/api/3/issue/IMAN-9500/worklog',
      // 2026-12-15 00:00 to 2026-12-16 00:00 in America/Detroit (UTC-5), one millisecond early at the start.
      query: { startAt: 50, startedAfter: Date.UTC(2026, 11, 15, 5) - 1, startedBefore: Date.UTC(2026, 11, 16, 5) },
      headers: { Accept: 'application/json' },
    });
    expect(addWorklogRequest(worklog)).toEqual({
      method: 'POST',
      path: '/rest/api/3/issue/IMAN-9500/worklog',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: { timeSpentSeconds: 5400, started: '2026-12-15T08:30:00.000-0500', comment: commentToAdf('Analyze & Summarize Code, Video Tutorials') },
    });
  });

  it('reads a 23-hour day and a 25-hour day in full', () => {
    const hours = (date) => { const { query } = listWorklogsRequest({ ticket: 'IMAN-1', date }); return (query.startedBefore - query.startedAfter - 1) / 3600000; };
    expect(hours('2026-03-08')).toBe(23);
    expect(hours('2026-11-01')).toBe(25);
  });

  it('builds URLs and prints a request without the credential', () => {
    expect(requestUrl(listWorklogsRequest(worklog), 'https://example.atlassian.net/')).toBe(`https://example.atlassian.net/rest/api/3/issue/IMAN-9500/worklog?startAt=0&startedAfter=${Date.UTC(2026, 11, 15, 5) - 1}&startedBefore=${Date.UTC(2026, 11, 16, 5)}`);
    const text = formatRequest(addWorklogRequest(worklog));
    expect(text.split('\n').slice(0, 4)).toEqual(['POST {JIRA_BASE_URL}/rest/api/3/issue/IMAN-9500/worklog', 'Authorization: Basic <redacted>', 'Accept: application/json', 'Content-Type: application/json']);
    expect(JSON.parse(text.slice(text.indexOf('{', 10)))).toEqual(addWorklogRequest(worklog).body);
  });

  it('lists the calls for a plan: myself, then a read and an add per worklog', () => {
    const plan = planNotes([note('2026-12-15', SAMPLE), note('2026-12-16', ['- PW-1 (09:00–09:15): A'])]);
    expect(plannedCalls(plan).map((call) => `${call.request.method} ${call.request.path}`)).toEqual([
      'GET /rest/api/3/myself',
      'GET /rest/api/3/issue/IMAN-9500/worklog', 'POST /rest/api/3/issue/IMAN-9500/worklog',
      'GET /rest/api/3/issue/PW-1/worklog', 'POST /rest/api/3/issue/PW-1/worklog',
    ]);
  });
});

describe('reconciling with what Jira already has', () => {
  const [worklog] = planOne('2026-12-15', SAMPLE).worklogs;
  const me = { accountId: 'me' };
  const logged = (started, timeSpentSeconds, accountId = 'me') => ({ author: { accountId }, started, timeSpentSeconds });

  it('adds when I have nothing on that ticket and date', () => {
    expect(reconcile(worklog, [], me)).toEqual({ status: 'add', existingSeconds: 0 });
    expect(reconcile(worklog, [logged('2026-12-15T08:30:00.000-0500', 5400, 'someone-else')], me).status).toBe('add');
    expect(reconcile(worklog, [logged('2026-12-14T08:30:00.000-0500', 5400), logged('2026-12-16T00:00:00.000-0500', 5400)], me).status).toBe('add');
  });

  it('skips when my total for the date already matches, however it is split', () => {
    expect(reconcile(worklog, [logged('2026-12-15T08:30:00.000-0500', 5400)], me)).toEqual({ status: 'skip', existingSeconds: 5400 });
    expect(reconcile(worklog, [logged('2026-12-15T00:00:00.000-0500', 3600), logged('2026-12-15T13:30:00.000+0000', 1800)], me).status).toBe('skip');
  });

  it('reports a conflict when my total differs', () => {
    expect(reconcile(worklog, [logged('2026-12-15T08:30:00.000-0500', 3600)], me)).toEqual({ status: 'conflict', existingSeconds: 3600 });
  });

  it('decides the date in the note zone, whatever offset Jira reports', () => {
    // 04:30 UTC on the 16th is 23:30 on the 15th in America/Detroit.
    expect(matchingSeconds([logged('2026-12-16T04:30:00.000+0000', 900)], { accountId: 'me', date: '2026-12-15' })).toEqual({ count: 1, seconds: 900 });
    expect(matchingSeconds([logged('2026-12-16T05:00:00.000+0000', 900)], { accountId: 'me', date: '2026-12-15' })).toEqual({ count: 0, seconds: 0 });
  });
});
