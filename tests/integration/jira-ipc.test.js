// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { FAKE_BASE_URL, FAKE_EMAIL, FAKE_TOKEN, fakeJira } from '../helpers/fake-jira.js';
import { fakeSecurity } from '../helpers/fake-keychain.js';

// The app's Jira handlers, run against the in-memory Jira and a stand-in keychain. Nothing here can reach a
// real site or a real keychain: both are passed in.
const { registerJiraIpc } = createRequire(import.meta.url)('../../electron/jira-ipc.cjs');

const WEEK = '2026-12-14';
const NOTE = '# Tasks\n- IMAN-1 (09:00–10:00): Write Guide\n- IMAN-2 (10:00–10:30): Review\n- Standup (10:30–10:45)';
const SETTINGS = { baseUrl: FAKE_BASE_URL, email: FAKE_EMAIL, noteZone: '', jiraZone: '' };

let userData;
let vault;
let jira;
let security;
let handlers;
let progress;
const event = { sender: { send: (channel, item) => progress.push([channel, item]) } };
const call = (channel, input) => handlers[channel](event, input);

function register(overrides = {}) {
  handlers = {};
  registerJiraIpc({ ipcMain: { handle: (channel, fn) => { handlers[channel] = fn; } }, userData: () => userData, exec: security.exec, fetch: jira.fetch, sleep: async () => {}, platform: 'darwin', ...overrides });
}
const writeNote = (date, content) => fs.writeFile(path.join(vault, `${date}.md`), content);
const statuses = (result) => result.days.flatMap((day) => day.worklogs.map((worklog) => `${day.date} ${worklog.ticket} ${worklog.status}`));

beforeEach(async () => {
  userData = await fs.mkdtemp(path.join(os.tmpdir(), 'jira-ipc-'));
  vault = path.join(userData, 'vault');
  await fs.mkdir(vault);
  await fs.writeFile(path.join(userData, 'notes-directory.json'), JSON.stringify({ directory: vault }));
  await writeNote('2026-12-15', NOTE);
  jira = fakeJira({ issues: ['IMAN-1', 'IMAN-2'] });
  security = fakeSecurity();
  progress = [];
  register();
});
afterEach(async () => { await fs.rm(userData, { recursive: true, force: true }); });

const configure = async () => expect(await call('jira:save-settings', { ...SETTINGS, token: FAKE_TOKEN })).toMatchObject({ ok: true });

describe('settings', () => {
  it('start empty and not ready', async () => {
    expect(await call('jira:get-settings')).toEqual({
      baseUrl: '', email: '', noteZone: '', jiraZone: '', hasToken: false, tokenError: '', canStoreToken: true, keychainItem: 'time-log-jira',
      defaults: { noteZone: 'America/Detroit', jiraZone: 'America/Chicago' }, ready: false,
    });
  });

  it('save the site and email to a file and the token to the keychain, and never hand the token back', async () => {
    const saved = await call('jira:save-settings', { baseUrl: `${FAKE_BASE_URL}/`, email: ` ${FAKE_EMAIL} `, noteZone: '', jiraZone: 'America/Denver', token: ` ${FAKE_TOKEN} ` });
    expect(saved).toMatchObject({ ok: true, settings: { baseUrl: FAKE_BASE_URL, email: FAKE_EMAIL, jiraZone: 'America/Denver', hasToken: true, ready: true } });
    expect(JSON.stringify(saved)).not.toContain(FAKE_TOKEN);
    expect(security.token).toBe(FAKE_TOKEN);
    expect(security.argv().join(' ')).not.toContain(FAKE_TOKEN);
    const file = await fs.readFile(path.join(userData, 'jira-settings.json'), 'utf8');
    expect(JSON.parse(file)).toEqual({ baseUrl: FAKE_BASE_URL, email: FAKE_EMAIL, noteZone: '', jiraZone: 'America/Denver' });
    expect(file).not.toContain(FAKE_TOKEN);
    expect(JSON.stringify(await call('jira:get-settings'))).not.toContain(FAKE_TOKEN);
  });

  it('keep the saved token when the token box is left empty', async () => {
    await configure();
    expect(await call('jira:save-settings', { ...SETTINGS, jiraZone: 'America/Denver', token: '' })).toMatchObject({ ok: true, settings: { hasToken: true } });
    expect(security.token).toBe(FAKE_TOKEN);
  });

  it('refuse bad values and save nothing', async () => {
    const result = await call('jira:save-settings', { baseUrl: 'http://fake-jira.example', email: 'nope', jiraZone: 'Central', token: FAKE_TOKEN });
    expect(result.ok).toBe(false);
    expect(Object.keys(result.errors)).toEqual(['baseUrl', 'email', 'jiraZone']);
    expect(security.token).toBeNull();
    await expect(fs.access(path.join(userData, 'jira-settings.json'))).rejects.toThrow();
    expect((await call('jira:save-settings', { ...SETTINGS, token: 'has a space' })).errors.token).toContain('does not look like an API token');
  });

  it('cannot save a token where there is no keychain', async () => {
    register({ exec: undefined });
    expect(await call('jira:get-settings')).toMatchObject({ canStoreToken: false, hasToken: false });
    expect(await call('jira:save-settings', { ...SETTINGS, token: FAKE_TOKEN })).toEqual({ ok: false, errors: { token: 'This app can only save a token in the macOS keychain.' } });
    expect(await call('jira:save-settings', SETTINGS)).toMatchObject({ ok: true, settings: { ready: false } });
    expect(security.calls).toEqual([]);
  });

  it('remove the token', async () => {
    await configure();
    expect(await call('jira:remove-token')).toMatchObject({ ok: true, settings: { hasToken: false, ready: false } });
    expect(security.token).toBeNull();
  });
});

describe('test connection', () => {
  it('says who Jira thinks this is', async () => {
    jira = fakeJira({ timeZone: 'America/Denver' });
    register();
    await configure();
    expect(await call('jira:test')).toEqual({ status: 'connected', name: 'Test User', profileZone: 'America/Denver', jiraZone: 'America/Chicago' });
    expect(jira.requests.map((request) => `${request.method} ${request.path}`)).toEqual(['GET /rest/api/3/myself']);
  });

  it('reports a wrong token without repeating it, and missing settings without a request', async () => {
    expect(await call('jira:test')).toMatchObject({ status: 'not-ready' });
    expect(jira.requests).toEqual([]);
    await call('jira:save-settings', { ...SETTINGS, token: 'not-the-token' });
    const result = await call('jira:test');
    expect(result.status).toBe('error');
    expect(result.message).toContain('Could not sign in to Jira.');
    expect(result.message).not.toContain('not-the-token');
  });
});

describe('check', () => {
  it('needs settings', async () => {
    expect(await call('jira:check', { weekStart: WEEK })).toEqual({ status: 'not-ready', message: 'Add your Jira site, email and API token in Jira Settings first.' });
    expect(jira.requests).toEqual([]);
  });

  it('marks each worklog and writes nothing', async () => {
    await configure();
    jira.seed('IMAN-2', '2026-12-15T10:00:00.000-0500', 3600);
    const result = await call('jira:check', { weekStart: WEEK });
    expect(result).toMatchObject({ status: 'checked', site: FAKE_BASE_URL, account: 'Test User', counts: { add: 1, added: 0, skip: 0, conflict: 1, failed: 0 }, addMinutes: 60, warnings: [] });
    expect(result.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(statuses(result)).toEqual(['2026-12-15 IMAN-1 add', '2026-12-15 IMAN-2 conflict']);
    expect(result.days[0].worklogs[1]).toMatchObject({ existingSeconds: 3600, minutes: 30, startedTime: '10:00', comment: 'Review' });
    expect(result.days[0].skipped).toEqual([{ line: 4, text: 'Standup (10:30–10:45)' }]);
    expect(jira.posts()).toEqual([]);
    expect(JSON.stringify(result)).not.toContain(FAKE_TOKEN);
  });

  it('uses the saved time zones and warns when the Jira profile differs', async () => {
    jira = fakeJira({ issues: ['IMAN-1', 'IMAN-2'], timeZone: 'America/Denver' });
    register();
    await configure();
    const result = await call('jira:check', { weekStart: WEEK });
    expect(result.warnings).toEqual(['Your Jira profile time zone is America/Denver, not America/Chicago. Change the Jira time zone in Jira Settings if that is right.']);
    await call('jira:save-settings', { ...SETTINGS, jiraZone: 'America/Denver' });
    expect((await call('jira:check', { weekStart: WEEK })).warnings).toEqual([]);
  });

  it('stops on a problem in the notes before asking Jira anything', async () => {
    await configure();
    await writeNote('2026-12-16', '# Tasks\n- IMAN-1 (09:00–?): Open');
    const result = await call('jira:check', { weekStart: WEEK });
    expect(result.status).toBe('note-errors');
    expect(result.errors).toEqual([expect.stringContaining('2026-12-16.md:2: IMAN-1 has no usable time')]);
    expect(jira.requests).toEqual([]);
  });

  it('reports an empty week, a week that is not a date, and a missing notes folder', async () => {
    await configure();
    expect(await call('jira:check', { weekStart: '2026-11-02' })).toMatchObject({ status: 'empty' });
    expect(await call('jira:check', { weekStart: '../../etc' })).toMatchObject({ status: 'error', message: 'That is not a week.' });
    expect(await call('jira:check', {})).toMatchObject({ status: 'error' });
    await fs.rm(path.join(userData, 'notes-directory.json'));
    expect(await call('jira:check', { weekStart: WEEK })).toMatchObject({ status: 'error', message: 'Choose your notes folder first.' });
    expect(jira.requests).toEqual([]);
  });

  it('reports a ticket Jira cannot find as failed, and a sign-in failure as an error', async () => {
    await configure();
    jira.issues.delete('IMAN-2');
    const result = await call('jira:check', { weekStart: WEEK });
    expect(statuses(result)).toEqual(['2026-12-15 IMAN-1 add', '2026-12-15 IMAN-2 failed']);
    expect(result.days[0].worklogs[1].detail).toContain('HTTP 404');
    security.token = 'expired-token';
    expect(await call('jira:check', { weekStart: WEEK })).toMatchObject({ status: 'error', message: expect.stringContaining('Could not sign in to Jira.') });
  });

  it('runs one at a time', async () => {
    await configure();
    const [first, second] = await Promise.all([call('jira:check', { weekStart: WEEK }), call('jira:check', { weekStart: WEEK })]);
    expect(first.status).toBe('checked');
    expect(second).toEqual({ status: 'busy', message: 'A Jira run is already in progress.' });
  });
});

describe('add', () => {
  it('is refused without a check of the same week', async () => {
    await configure();
    expect(await call('jira:add', { weekStart: WEEK, fingerprint: 'a'.repeat(64) })).toMatchObject({ status: 'stale' });
    const { fingerprint } = await call('jira:check', { weekStart: WEEK });
    expect(await call('jira:add', { weekStart: '2026-12-07', fingerprint })).toMatchObject({ status: 'stale' });
    expect(await call('jira:add', { weekStart: WEEK })).toMatchObject({ status: 'stale' });
    expect(jira.posts()).toEqual([]);
  });

  it('adds the missing worklogs, reports each as it lands, and cannot be repeated without a new check', async () => {
    await configure();
    const { fingerprint } = await call('jira:check', { weekStart: WEEK });
    const result = await call('jira:add', { weekStart: WEEK, fingerprint });
    expect(result).toMatchObject({ status: 'done', site: FAKE_BASE_URL, account: 'Test User', counts: { add: 0, added: 2, skip: 0, conflict: 0, failed: 0 } });
    expect(statuses(result)).toEqual(['2026-12-15 IMAN-1 added', '2026-12-15 IMAN-2 added']);
    expect(progress).toEqual([
      ['jira:progress', { date: '2026-12-15', ticket: 'IMAN-1', status: 'added' }],
      ['jira:progress', { date: '2026-12-15', ticket: 'IMAN-2', status: 'added' }],
    ]);
    expect(jira.worklogs.map((worklog) => [worklog.issue, worklog.started, worklog.timeSpentSeconds])).toEqual([
      ['IMAN-1', '2026-12-15T09:00:00.000-0500', 3600],
      ['IMAN-2', '2026-12-15T10:00:00.000-0500', 1800],
    ]);

    expect(await call('jira:add', { weekStart: WEEK, fingerprint })).toMatchObject({ status: 'stale' });
    const again = await call('jira:check', { weekStart: WEEK });
    expect(again.counts).toMatchObject({ add: 0, skip: 2 });
    expect((await call('jira:add', { weekStart: WEEK, fingerprint: again.fingerprint })).counts).toMatchObject({ added: 0, skip: 2 });
    expect(jira.worklogs).toHaveLength(2);
  });

  it('refuses when a note changed after the check', async () => {
    await configure();
    const { fingerprint } = await call('jira:check', { weekStart: WEEK });
    await writeNote('2026-12-15', NOTE.replace('09:00–10:00', '09:00–11:00').replace('10:00–10:30', '11:00–11:30'));
    expect(await call('jira:add', { weekStart: WEEK, fingerprint })).toEqual({ status: 'stale', message: 'The notes or the Jira settings changed since the check, so nothing was added. Check again.' });
    expect(jira.posts()).toEqual([]);
  });

  it('refuses when the settings changed after the check', async () => {
    await configure();
    const { fingerprint } = await call('jira:check', { weekStart: WEEK });
    await call('jira:save-settings', { ...SETTINGS, jiraZone: 'America/Denver' });
    expect(await call('jira:add', { weekStart: WEEK, fingerprint })).toMatchObject({ status: 'stale' });
    expect(jira.posts()).toEqual([]);
  });

  it('reads Jira again first, so time logged since the check is not logged twice', async () => {
    await configure();
    const { fingerprint } = await call('jira:check', { weekStart: WEEK });
    jira.seed('IMAN-1', '2026-12-15T09:00:00.000-0500', 3600);
    const result = await call('jira:add', { weekStart: WEEK, fingerprint });
    expect(statuses(result)).toEqual(['2026-12-15 IMAN-1 skip', '2026-12-15 IMAN-2 added']);
    expect(jira.posts().map((post) => post.path)).toEqual(['/rest/api/3/issue/IMAN-2/worklog']);
  });

  it('does not post twice when a save times out but went through, and reports a failure after adding the rest', async () => {
    await configure();
    let check = await call('jira:check', { weekStart: WEEK });
    jira.failNext('POST', 'timeout-after-save', { path: 'IMAN-1' });
    for (let attempt = 0; attempt < 3; attempt += 1) jira.failNext('POST', 503, { path: 'IMAN-2' });
    const result = await call('jira:add', { weekStart: WEEK, fingerprint: check.fingerprint });
    expect(statuses(result)).toEqual(['2026-12-15 IMAN-1 added', '2026-12-15 IMAN-2 failed']);
    expect(result.days[0].worklogs[1].detail).toContain('after 3 attempts; nothing was saved');
    expect(jira.worklogs.map((worklog) => worklog.issue)).toEqual(['IMAN-1']);
    check = await call('jira:check', { weekStart: WEEK });
    expect(statuses(check)).toEqual(['2026-12-15 IMAN-1 skip', '2026-12-15 IMAN-2 add']);
  });

  it('stops on a note problem that appeared after the check', async () => {
    await configure();
    const { fingerprint } = await call('jira:check', { weekStart: WEEK });
    await writeNote('2026-12-16', '# Tasks\n- IMAN-1 (09:00–?): Open');
    expect(await call('jira:add', { weekStart: WEEK, fingerprint })).toMatchObject({ status: 'note-errors' });
    expect(jira.posts()).toEqual([]);
  });
});
