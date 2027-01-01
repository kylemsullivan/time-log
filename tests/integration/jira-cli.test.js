// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { run } from '../../cli/jira-worklogs.mjs';
import { FAKE_ENV, FAKE_TOKEN, fakeJira } from '../helpers/fake-jira.js';

const SAMPLE = [
  '# Tasks', '',
  '- IMAN-9500 (00:00–01:00, 08:30–09:00): Analyze & Summarize Code, Video Tutorials',
  '- Standup (09:30–09:45)',
  '-', '',
  '# PRs', '', '- IMAN-6859',
].join('\n');
const WEEK = ['--from', '2026-12-14', '--to', '2026-12-20'];
const NOW = Date.UTC(2026, 11, 16, 17); // Wednesday 2026-12-16, midday in America/Detroit

let vault;
let jira;

async function writeNote(relativePath, content) {
  const filePath = path.join(vault, relativePath);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content);
  return filePath;
}

// Runs the CLI against the fake Jira and returns its exit code and everything it printed.
async function cli(args, { env = FAKE_ENV } = {}) {
  const out = [];
  const err = [];
  const sleeps = [];
  const code = await run({ argv: [vault, ...args], env, print: (line) => out.push(line), printError: (line) => err.push(line), fetch: jira.fetch, sleep: async (ms) => { sleeps.push(ms); }, now: () => NOW });
  return { code, out: out.join('\n'), err: err.join('\n'), sleeps };
}

beforeEach(async () => {
  vault = await fs.mkdtemp(path.join(os.tmpdir(), 'jira-cli-'));
  jira = fakeJira({ issues: ['IMAN-9500', 'IMAN-1', 'IMAN-2', 'PW-7'] });
});
afterEach(async () => { await fs.rm(vault, { recursive: true, force: true }); });

describe('dry run', () => {
  it('is the default: prints the plan and writes nothing', async () => {
    await writeNote('2026/12/2026-12-15.md', SAMPLE);
    const { code, out, err } = await cli(WEEK);
    expect(code).toBe(0);
    expect(err).toBe('');
    expect(out).toContain('2026-12-15 Tue  1.50h');
    expect(out).toMatch(/add +IMAN-9500 +1\.50h {2}from 08:30 {2}Analyze & Summarize Code, Video Tutorials/);
    expect(out).toContain('not a ticket Standup (09:30–09:45)');
    expect(out).toContain('Dry run: 1 to add, 0 already logged, 0 conflicting, 0 failed. Nothing was sent. Add --submit to write.');
    expect(jira.posts()).toEqual([]);
    expect(jira.worklogs).toEqual([]);
  });

  it('shows existing worklogs as already logged or conflicting', async () => {
    await writeNote('2026-12-15.md', '# Tasks\n- IMAN-1 (09:00–10:00): Same\n- IMAN-2 (10:00–10:30): Different\n- PW-7 (11:00–11:15): New');
    jira.seed('IMAN-1', '2026-12-15T09:00:00.000-0500', 3600);
    jira.seed('IMAN-2', '2026-12-15T10:00:00.000-0500', 3600);
    const { code, out } = await cli(WEEK);
    expect(code).toBe(0);
    expect(out).toMatch(/skip +IMAN-1 .*\[already logged\]/);
    expect(out).toMatch(/conflict +IMAN-2 .*\[Jira already has 1\.00h from you; left alone\]/);
    expect(out).toMatch(/add +PW-7 /);
    expect(out).toContain('Dry run: 1 to add, 1 already logged, 1 conflicting, 0 failed.');
  });

  it('defaults to the current week', async () => {
    await writeNote('2026-12-13.md', '# Tasks\n- IMAN-1 (09:00–10:00): Last week');
    await writeNote('2026-12-14.md', '# Tasks\n- IMAN-1 (09:00–10:00): Monday');
    await writeNote('2026-12-20.md', '# Tasks\n- IMAN-2 (09:00–10:00): Sunday');
    await writeNote('2026-12-21.md', '# Tasks\n- IMAN-2 (09:00–10:00): Next week');
    const { out } = await cli([]);
    expect(out).toContain('Dates: 2026-12-14 to 2026-12-20 (2 notes)');
    expect(out).not.toContain('Last week');
    expect(out).not.toContain('Next week');
  });

  it('warns when a worklog cannot start on the note date in the Jira zone, and when the profile zone differs', async () => {
    jira = fakeJira({ timeZone: 'America/Denver' });
    await writeNote('2026-12-15.md', '# Tasks\n- IMAN-9500 (00:00–00:45): Late night');
    const { code, out } = await cli(WEEK);
    expect(code).toBe(0);
    expect(out).toContain('2026-12-15 IMAN-9500: no block falls on 2026-12-15 in America/Chicago. Using 00:00, which Jira will show on 2026-12-14.');
    expect(out).toContain('Your Jira profile time zone is America/Denver, not America/Chicago.');
  });

  it('reports a ticket Jira cannot find as failed and exits non-zero', async () => {
    await writeNote('2026-12-15.md', '# Tasks\n- NOPE-1 (09:00–10:00): Missing\n- IMAN-1 (10:00–11:00): Fine');
    const { code, out } = await cli(WEEK);
    expect(code).toBe(1);
    expect(out).toMatch(/failed +NOPE-1 .*HTTP 404/);
    expect(out).toContain('1 to add, 0 already logged, 0 conflicting, 1 failed');
  });
});

describe('note errors', () => {
  it('lists every problem with its file and line, and makes no Jira calls, even with --submit', async () => {
    const first = await writeNote('2026-12-15.md', '# Tasks\n- IMAN-1 (09:00–10:00)\n- IMAN-2 (17:15–?): Open\n- PW-7 (11:00–11:15): Fine');
    const second = await writeNote('2026-12-16.md', '# Tasks\n- IMAN-1 (09:00–10:00): A\n- IMAN-2 (09:30–10:30): B');
    const { code, out, err } = await cli([...WEEK, '--submit']);
    expect(code).toBe(2);
    expect(err).toContain('3 problems in the notes. Nothing was sent to Jira.');
    expect(err).toContain(`${first}:2: IMAN-1 is missing a description`);
    expect(err).toContain(`${first}:3: IMAN-2 has no usable time`);
    expect(err).toContain('    - IMAN-2 (17:15–?): Open');
    expect(err).toContain(`${second}:3: IMAN-2 09:30–10:30 overlaps IMAN-1 09:00–10:00`);
    expect(out).not.toContain('PW-7');
    expect(jira.requests).toEqual([]);
  });

  it('stops on two files for one date', async () => {
    await writeNote('2026/12/2026-12-15.md', SAMPLE);
    await writeNote('archive/2026-12-15.md', SAMPLE);
    const { code, err } = await cli([...WEEK, '--submit']);
    expect(code).toBe(2);
    expect(err).toContain('2026-12-15 has 2 files');
    expect(jira.requests).toEqual([]);
  });

  it('ignores files outside the range, in dot folders, or not named exactly YYYY-MM-DD.md', async () => {
    await writeNote('2026-12-15.md', SAMPLE);
    await writeNote('2026-06-04.md', '# Tasks\n- IMAN-24: Untimed Work');
    await writeNote('.trash/2026-12-15.md', SAMPLE);
    await writeNote('2026-12-15 (conflict).md', '# Tasks\n- IMAN-1: broken');
    await writeNote('In Progress.md', '- IMAN-1: broken');
    const { code, out } = await cli(WEEK);
    expect(code).toBe(0);
    expect(out).toContain('(1 note)');
  });
});

describe('--offline', () => {
  it('prints the plan without credentials or any request', async () => {
    await writeNote('2026-12-15.md', SAMPLE);
    const { code, out } = await cli([...WEEK, '--offline'], { env: {} });
    expect(code).toBe(0);
    expect(out).toMatch(/planned +IMAN-9500 +1\.50h/);
    expect(out).toContain('Offline check: 1 worklog planned, 1.50h. Jira was not contacted.');
    expect(jira.requests).toEqual([]);
  });
});

describe('--submit', () => {
  it('adds the missing worklogs, and a second run adds nothing', async () => {
    await writeNote('2026-12-15.md', SAMPLE);
    await writeNote('2026-12-16.md', '# Tasks\n- IMAN-1 (09:00–10:00): A\n- IMAN-1 (13:00–13:30): B\n- PW-7 (10:00–10:15): Review `pr`');
    const first = await cli([...WEEK, '--submit']);
    expect(first.code).toBe(0);
    expect(first.out).toContain('Done: 3 added, 0 skipped, 0 conflicting, 0 failed.');
    expect(jira.worklogs.map((worklog) => [worklog.issue, worklog.started, worklog.timeSpentSeconds])).toEqual([
      ['IMAN-9500', '2026-12-15T08:30:00.000-0500', 5400],
      ['IMAN-1', '2026-12-16T09:00:00.000-0500', 5400],
      ['PW-7', '2026-12-16T10:00:00.000-0500', 900],
    ]);
    expect(jira.worklogs[1].comment.content[0].content).toEqual([{ type: 'text', text: 'A; B' }]);

    const second = await cli([...WEEK, '--submit']);
    expect(second.code).toBe(0);
    expect(second.out).toContain('Done: 0 added, 3 skipped, 0 conflicting, 0 failed.');
    expect(jira.worklogs).toHaveLength(3);
    expect(jira.posts()).toHaveLength(3);
  });

  it('leaves a conflicting worklog alone and still adds the rest', async () => {
    await writeNote('2026-12-15.md', '# Tasks\n- IMAN-1 (09:00–10:00): Mine\n- IMAN-2 (10:00–10:30): New');
    jira.seed('IMAN-1', '2026-12-15T09:00:00.000-0500', 1800);
    jira.seed('IMAN-1', '2026-12-15T09:00:00.000-0500', 7200, 'a-colleague');
    const { code, out } = await cli([...WEEK, '--submit']);
    expect(code).toBe(0);
    expect(out).toMatch(/conflict +IMAN-1 .*\[Jira already has 0\.50h from you; left alone\]/);
    expect(out).toContain('Done: 1 added, 0 skipped, 1 conflicting, 0 failed.');
    expect(jira.posts().map((post) => post.path)).toEqual(['/rest/api/3/issue/IMAN-2/worklog']);
    expect(jira.worklogs.filter((worklog) => worklog.issue === 'IMAN-1')).toHaveLength(2);
  });

  it.each(['timeout-after-save', '503-after-save'])('does not post twice when a POST fails with %s but was saved', async (mode) => {
    await writeNote('2026-12-15.md', SAMPLE);
    jira.failNext('POST', mode);
    const { code, out } = await cli([...WEEK, '--submit']);
    expect(code).toBe(0);
    expect(out).toMatch(/added +2026-12-15 IMAN-9500 1\.50h {2}\[saved, confirmed after: POST/);
    expect(out).toContain('Done: 1 added, 0 skipped, 0 conflicting, 0 failed.');
    expect(jira.posts()).toHaveLength(1);
    expect(jira.worklogs).toHaveLength(1);
    // The ticket was read again after the failed POST, before anything else was sent.
    const afterPost = jira.requests.slice(jira.requests.findIndex((request) => request.method === 'POST') + 1);
    expect(afterPost.map((request) => request.method)).toEqual(['GET']);
  });

  it.each(['timeout', 'dropped', 503])('re-reads and then retries when a POST fails with %s and was not saved', async (mode) => {
    await writeNote('2026-12-15.md', SAMPLE);
    jira.failNext('POST', mode);
    const { code, out, sleeps } = await cli([...WEEK, '--submit']);
    expect(code).toBe(0);
    expect(out).toContain('Done: 1 added, 0 skipped, 0 conflicting, 0 failed.');
    expect(jira.requests.map((request) => request.method).slice(-3)).toEqual(['POST', 'GET', 'POST']);
    expect(jira.worklogs).toHaveLength(1);
    expect(sleeps).toEqual([1000]);
  });

  it('waits for Retry-After on a 429', async () => {
    await writeNote('2026-12-15.md', SAMPLE);
    jira.failNext('POST', 429, { retryAfter: '12' });
    const { code, sleeps } = await cli([...WEEK, '--submit']);
    expect(code).toBe(0);
    expect(sleeps).toEqual([12000]);
    expect(jira.worklogs).toHaveLength(1);
  });

  it('exits non-zero when a worklog could not be added, after adding the others', async () => {
    await writeNote('2026-12-15.md', '# Tasks\n- IMAN-1 (09:00–10:00): Fails\n- IMAN-2 (10:00–10:30): Works');
    for (let attempt = 0; attempt < 3; attempt += 1) jira.failNext('POST', 503, { path: 'IMAN-1' });
    const { code, out } = await cli([...WEEK, '--submit']);
    expect(code).toBe(1);
    expect(out).toMatch(/failed +2026-12-15 IMAN-1 .*HTTP 503.*after 3 attempts; nothing was saved/);
    expect(out).toContain('Done: 1 added, 0 skipped, 0 conflicting, 1 failed.');
    expect(jira.worklogs.map((worklog) => worklog.issue)).toEqual(['IMAN-2']);
  });

  it('fails without retrying on a rejected request', async () => {
    await writeNote('2026-12-15.md', SAMPLE);
    jira.issues.delete('IMAN-9500');
    const { code, out } = await cli([...WEEK, '--submit']);
    expect(code).toBe(1);
    expect(out).toMatch(/failed +IMAN-9500 .*HTTP 404/);
    expect(jira.posts()).toEqual([]);
  });
});

describe('setup problems', () => {
  it('names the missing environment variables and never prints the token', async () => {
    await writeNote('2026-12-15.md', SAMPLE);
    const missing = await cli(WEEK, { env: { JIRA_EMAIL: 'me@example.com' } });
    expect(missing.code).toBe(2);
    expect(missing.err).toContain('Set JIRA_BASE_URL, JIRA_API_TOKEN first');

    const wrong = await cli(WEEK, { env: { ...FAKE_ENV, JIRA_API_TOKEN: 'not-the-token' } });
    expect(wrong.code).toBe(1);
    expect(wrong.err).toContain('Could not sign in to Jira.');
    const ok = await cli([...WEEK, '--submit']);
    for (const text of [missing, wrong, ok].flatMap((result) => [result.out, result.err])) {
      expect(text).not.toContain(FAKE_TOKEN);
      expect(text).not.toContain('not-the-token');
    }
  });

  it('rejects bad arguments', async () => {
    expect((await cli(['--from', '12/15/2026'])).err).toContain('--from must be a date like 2026-12-15');
    expect((await cli(['--to', '2026-12-15'])).err).toContain('Give --from along with --to');
    expect((await cli(['--from', '2026-12-15', '--to', '2026-12-01'])).err).toContain('is before --from');
    expect((await cli(['--submit', '--offline'])).err).toContain('cannot be used together');
    expect((await cli(['--note-zone', 'Eastern'])).err).toContain('Unknown time zone "Eastern"');
    expect((await cli(['--bogus'])).code).toBe(2);
    expect(jira.requests).toEqual([]);
  });

  it('falls back to the folder saved by the app, and prints help', async () => {
    await writeNote('notes/2026-12-15.md', SAMPLE);
    await fs.writeFile(path.join(vault, 'notes-directory.json'), JSON.stringify({ directory: path.join(vault, 'notes') }));
    const out = [];
    const code = await run({ argv: [...WEEK, '--offline'], env: { TIME_LOG_USER_DATA: vault }, print: (line) => out.push(line), printError: () => {}, now: () => NOW });
    expect(code).toBe(0);
    expect(out.join('\n')).toContain(`Notes: ${path.join(vault, 'notes')}`);
    const help = [];
    expect(await run({ argv: ['--help'], env: {}, print: (line) => help.push(line) })).toBe(0);
    expect(help.join('\n')).toContain('Usage: npm run jira');
  });
});
