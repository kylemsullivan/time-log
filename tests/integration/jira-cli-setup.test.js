// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { run } from '../../cli/jira-worklogs.mjs';
import { ENV_NAMES } from '../../src/jira/credentials.js';
import { createKeychain } from '../../src/jira/keychain.js';
import { SETTINGS_FILE } from '../../src/jira/settings.js';
import { FAKE_BASE_URL, FAKE_EMAIL, FAKE_ENV, FAKE_TOKEN, fakeJira } from '../helpers/fake-jira.js';
import { fakeSecurity } from '../helpers/fake-keychain.js';

// Where the command finds its Jira settings: the shell, a `.env` file, the app's settings and the keychain.
// The `.env`, the keychain and the app's data folder here are all stand-ins in a temp folder.

const NOTE = '# Tasks\n- IMAN-9500 (08:30–09:00): Write Guide';
const WEEK = ['--from', '2026-12-14', '--to', '2026-12-20'];
const NOW = Date.UTC(2026, 11, 16, 17);
const ROOT = path.resolve(import.meta.dirname, '../..');

let folder;
let vault;
let envFile;
let jira;
let security;

async function cli(args, { env = {}, dotenv, withKeychain = true, platform = 'darwin', appSettings = false } = {}) {
  if (dotenv !== undefined) await fs.writeFile(envFile, dotenv);
  const out = [];
  const err = [];
  const keychain = withKeychain ? createKeychain({ exec: security.exec, platform, account: 'me' }) : null;
  const code = await run({ argv: [vault, ...args], env, envFile, keychain, appSettings, print: (line) => out.push(line), printError: (line) => err.push(line), fetch: jira.fetch, sleep: async () => {}, now: () => NOW });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'jira-cli-setup-'));
  vault = path.join(folder, 'vault');
  envFile = path.join(folder, '.env');
  await fs.mkdir(vault);
  await fs.writeFile(path.join(vault, '2026-12-15.md'), NOTE);
  jira = fakeJira();
  security = fakeSecurity({ token: FAKE_TOKEN });
});
afterEach(async () => { await fs.rm(folder, { recursive: true, force: true }); });

describe('.env and the keychain', () => {
  it('takes the site and email from .env and the token from the keychain', async () => {
    const { code, out, err } = await cli([...WEEK, '--submit'], { dotenv: `JIRA_BASE_URL=${FAKE_BASE_URL}\nJIRA_EMAIL=${FAKE_EMAIL}\n` });
    expect(err).toBe('');
    expect(code).toBe(0);
    expect(out).toContain(`Jira: ${FAKE_BASE_URL} as ${FAKE_EMAIL}. Token from the keychain.`);
    expect(out).toContain('Done: 1 added, 0 skipped, 0 conflicting, 0 failed.');
    expect(jira.worklogs).toHaveLength(1);
    expect(out).not.toContain(FAKE_TOKEN);
    expect(security.argv().join(' ')).not.toContain(FAKE_TOKEN);
  });

  it('lets the shell win over .env, field by field', async () => {
    const { code, out } = await cli(WEEK, { env: { JIRA_BASE_URL: FAKE_BASE_URL }, dotenv: `JIRA_BASE_URL=https://wrong.example\nJIRA_EMAIL=${FAKE_EMAIL}\n` });
    expect(code).toBe(0);
    expect(out).toContain(`Jira: ${FAKE_BASE_URL} as ${FAKE_EMAIL}.`);
  });

  it('does not touch the keychain when the token is in the shell or in .env', async () => {
    const shell = await cli(WEEK, { env: FAKE_ENV });
    expect(shell.out).toContain('Token from the environment.');
    const file = await cli(WEEK, { dotenv: `JIRA_BASE_URL=${FAKE_BASE_URL}\nJIRA_EMAIL=${FAKE_EMAIL}\nJIRA_API_TOKEN=${FAKE_TOKEN}\n` });
    expect(file.code).toBe(0);
    expect(file.out).toContain('Token from .env.');
    expect(file.out).not.toContain(FAKE_TOKEN);
    expect(security.calls).toEqual([]);
  });

  it('never touches the keychain or Jira with --offline', async () => {
    const { code, out } = await cli([...WEEK, '--offline'], { dotenv: `JIRA_BASE_URL=${FAKE_BASE_URL}\nJIRA_EMAIL=${FAKE_EMAIL}\n` });
    expect(code).toBe(0);
    expect(out).toContain('Jira was not contacted.');
    expect(security.calls).toEqual([]);
    expect(jira.requests).toEqual([]);
  });

  it('takes the time zones from .env, and an option wins over them', async () => {
    const dotenv = `TIME_LOG_NOTE_ZONE=America/Denver\nTIME_LOG_JIRA_ZONE=America/Denver\n`;
    expect((await cli([...WEEK, '--offline'], { dotenv })).out).toContain('Times are America/Denver; Jira profile is America/Denver.');
    expect((await cli([...WEEK, '--offline', '--note-zone', 'America/Detroit'], { dotenv })).out).toContain('Times are America/Detroit; Jira profile is America/Denver.');
    expect((await cli([...WEEK, '--offline'], { dotenv: 'TIME_LOG_NOTE_ZONE=Eastern\n' })).err).toContain('Unknown time zone "Eastern"');
  });

  it('reads only its own five names from .env, so it cannot point the command at another data folder', async () => {
    // The app's data folder here has a saved notes folder; a HOME with nothing in it stands in for the real one.
    await fs.writeFile(path.join(folder, 'notes-directory.json'), JSON.stringify({ directory: vault }));
    await fs.writeFile(envFile, `TIME_LOG_USER_DATA=${folder}\n`);
    const home = path.join(folder, 'home');
    await fs.mkdir(home);
    const err = [];
    const options = { argv: [...WEEK, '--offline'], envFile, print: () => {}, printError: (line) => err.push(line), now: () => NOW };
    expect(await run({ ...options, env: { HOME: home } })).toBe(2);
    expect(err.join('\n')).toContain('No notes folder.');
    expect(await run({ ...options, env: { HOME: home, TIME_LOG_USER_DATA: folder } })).toBe(0);
  });
});

describe('missing settings', () => {
  it('says what is missing and how to set each one, with no .env at all', async () => {
    security.token = null;
    const { code, err } = await cli(WEEK);
    expect(code).toBe(2);
    expect(err).toContain('Set JIRA_BASE_URL, JIRA_EMAIL, JIRA_API_TOKEN first, or use --offline to check the notes only.');
    expect(err).toContain('JIRA_BASE_URL, JIRA_EMAIL: copy .env.example to .env and fill them in');
    expect(err).toContain('JIRA_API_TOKEN: store it in the keychain with  security add-generic-password -a "$USER" -s time-log-jira -w');
    expect(jira.requests).toEqual([]);
  });

  it('treats the empty values of a fresh .env as missing, and does not read the token to say so', async () => {
    const example = await fs.readFile(path.join(ROOT, '.env.example'), 'utf8');
    const { code, err } = await cli(WEEK, { dotenv: example });
    expect(code).toBe(2);
    expect(err).toContain('Set JIRA_BASE_URL, JIRA_EMAIL first');
    expect(err).not.toContain('JIRA_API_TOKEN');
    expect(security.calls.map((call) => call.args)).toEqual([['find-generic-password', '-s', 'time-log-jira']]);
  });

  it('names only the token when the keychain has none, and points at .env where there is no keychain', async () => {
    security.token = null;
    const dotenv = `JIRA_BASE_URL=${FAKE_BASE_URL}\nJIRA_EMAIL=${FAKE_EMAIL}\n`;
    const mac = await cli(WEEK, { dotenv });
    expect(mac.code).toBe(2);
    expect(mac.err).toContain('Set JIRA_API_TOKEN first');
    expect(mac.err).not.toContain('copy .env.example');
    const linux = await cli(WEEK, { dotenv, platform: 'linux' });
    expect(linux.err).toContain('JIRA_API_TOKEN: set it in the shell or in .env. There is no macOS keychain here.');
    const none = await cli(WEEK, { dotenv, withKeychain: false });
    expect(none.err).toContain('There is no macOS keychain here.');
  });

  it('stops when .env cannot be read, naming the file', async () => {
    await fs.mkdir(envFile);
    const { code, err } = await cli(WEEK, { env: FAKE_ENV });
    expect(code).toBe(2);
    expect(err).toBe(`Could not read ${envFile} (EISDIR).`);
    expect(jira.requests).toEqual([]);
  });

  it('stops when the keychain cannot be read, without sending anything', async () => {
    security.failure = 51;
    const { code, err } = await cli([...WEEK, '--submit'], { dotenv: `JIRA_BASE_URL=${FAKE_BASE_URL}\nJIRA_EMAIL=${FAKE_EMAIL}\n` });
    expect(code).toBe(2);
    expect(err).toContain('Could not read the "time-log-jira" keychain item (security exit 51).');
    expect(err).not.toContain(FAKE_TOKEN);
    expect(jira.requests).toEqual([]);
  });
});

describe('the app settings', () => {
  const saveAppSettings = (values) => fs.writeFile(path.join(folder, SETTINGS_FILE), JSON.stringify(values));

  it('are used for the site, email and zones after the shell and .env', async () => {
    await saveAppSettings({ baseUrl: FAKE_BASE_URL, email: FAKE_EMAIL, noteZone: 'America/Detroit', jiraZone: 'America/Denver' });
    const { code, out } = await cli(WEEK, { env: { TIME_LOG_USER_DATA: folder }, appSettings: true });
    expect(code).toBe(0);
    expect(out).toContain(`Jira: ${FAKE_BASE_URL} as ${FAKE_EMAIL}. Token from the keychain.`);
    expect(out).toContain('Jira profile is America/Denver.');
    const overridden = await cli(WEEK, { env: { TIME_LOG_USER_DATA: folder }, appSettings: true, dotenv: 'JIRA_EMAIL=someone-else@example.com\n' });
    expect(overridden.out).toContain(`Jira: ${FAKE_BASE_URL} as someone-else@example.com.`);
    expect(overridden.code).toBe(1);
  });

  it('are not read unless the caller asks for them', async () => {
    await saveAppSettings({ baseUrl: FAKE_BASE_URL, email: FAKE_EMAIL });
    const { code, err } = await cli(WEEK, { env: { TIME_LOG_USER_DATA: folder } });
    expect(code).toBe(2);
    expect(err).toContain('Set JIRA_BASE_URL, JIRA_EMAIL first');
  });
});

describe('.env.example', () => {
  it('has the site and email as empty values and everything else commented out', async () => {
    const example = await fs.readFile(path.join(ROOT, '.env.example'), 'utf8');
    expect(parseEnv(example)).toEqual({ JIRA_BASE_URL: '', JIRA_EMAIL: '' });
    const commented = [...example.matchAll(/^# ([A-Z][A-Z0-9_]*)=/gm)].map((match) => match[1]);
    expect([...Object.keys(parseEnv(example)), ...commented]).toEqual(Object.values(ENV_NAMES));
  });
});
