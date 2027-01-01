// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { appSettingsSource, ENV_NAMES, envSource, keychainSource, readEnvFile, resolveFields } from '../../src/jira/credentials.js';
import { planFingerprint } from '../../src/jira/engine.js';
import { createKeychain, KEYCHAIN_SERVICE } from '../../src/jira/keychain.js';
import { appDataDirectory, readAppSettings, SETTINGS_FILE, validateSettings, writeAppSettings } from '../../src/jira/settings.js';
import { planNotes } from '../../src/lib/worklogs.js';
import { fakeSecurity } from '../helpers/fake-keychain.js';

const TOKEN = 'fake-Token_123=never-real';
let folder;
beforeEach(async () => { folder = await fs.mkdtemp(path.join(os.tmpdir(), 'jira-credentials-')); });
afterEach(async () => { await fs.rm(folder, { recursive: true, force: true }); });

describe('readEnvFile', () => {
  it('reads values, quotes, comments and an export prefix', async () => {
    const file = path.join(folder, '.env');
    await fs.writeFile(file, '# a comment\nJIRA_BASE_URL=https://fake-jira.example\nexport JIRA_EMAIL="me@example.com" # trailing\nJIRA_API_TOKEN=\n# TIME_LOG_NOTE_ZONE=America/Denver\n');
    expect(await readEnvFile(file)).toEqual({ JIRA_BASE_URL: 'https://fake-jira.example', JIRA_EMAIL: 'me@example.com', JIRA_API_TOKEN: '' });
  });

  it('treats a missing file as empty, and names the path, not the contents, when it cannot be read', async () => {
    expect(await readEnvFile(path.join(folder, 'nope', '.env'))).toEqual({});
    await expect(readEnvFile(folder)).rejects.toThrow(`Could not read ${folder} (EISDIR).`);
  });
});

describe('resolveFields', () => {
  const source = (name, values, reads = []) => ({ name, read: async () => { reads.push(name); return values; } });

  it('takes each field from the first source that has it, ignoring blanks', async () => {
    const result = await resolveFields(['baseUrl', 'email', 'token'], [
      source('first', { baseUrl: '  ', email: 'first@example.com' }),
      source('second', { baseUrl: 'https://second.example', email: 'second@example.com' }),
    ]);
    expect(result.values).toEqual({ baseUrl: 'https://second.example', email: 'first@example.com' });
    expect(result.origin).toEqual({ baseUrl: 'second', email: 'first' });
    expect(result.missing).toEqual(['token']);
  });

  it('does not read a later source once every field is filled', async () => {
    const reads = [];
    await resolveFields(['token'], [source('shell', { token: TOKEN }, reads), source('keychain', { token: 'other' }, reads)]);
    expect(reads).toEqual(['shell']);
  });

  it('maps environment names to fields and takes nothing else from an environment', async () => {
    const env = { JIRA_BASE_URL: ' https://fake-jira.example ', JIRA_EMAIL: 'me@example.com', JIRA_API_TOKEN: TOKEN, TIME_LOG_NOTE_ZONE: 'America/Denver', HOME: '/somewhere' };
    expect(envSource('the environment', env).read()).toEqual({ baseUrl: 'https://fake-jira.example', email: 'me@example.com', token: TOKEN, noteZone: 'America/Denver', jiraZone: '' });
    expect(Object.values(ENV_NAMES)).toEqual(['JIRA_BASE_URL', 'JIRA_EMAIL', 'JIRA_API_TOKEN', 'TIME_LOG_NOTE_ZONE', 'TIME_LOG_JIRA_ZONE']);
  });

  it('reads the token from the keychain, and nothing when there is no keychain', async () => {
    const security = fakeSecurity({ token: TOKEN });
    expect(await keychainSource(createKeychain({ exec: security.exec, platform: 'darwin', account: 'me' })).read()).toEqual({ token: TOKEN });
    expect(await keychainSource(null).read()).toEqual({ token: '' });
    expect(await keychainSource(createKeychain({ exec: security.exec, platform: 'linux', account: 'me' })).read()).toEqual({ token: '' });
  });
});

describe('the keychain', () => {
  const setup = (options) => { const security = fakeSecurity(options); return { security, keychain: createKeychain({ exec: security.exec, platform: 'darwin', account: 'me' }) }; };

  it('is unavailable off macOS and when no exec is given', async () => {
    const security = fakeSecurity({ token: TOKEN });
    for (const keychain of [createKeychain({ exec: security.exec, platform: 'linux', account: 'me' }), createKeychain({ platform: 'darwin', account: 'me' })]) {
      expect(keychain.available).toBe(false);
      expect(await keychain.has()).toBe(false);
      expect(await keychain.read()).toBe('');
      await expect(keychain.save(TOKEN)).rejects.toThrow('not available');
    }
    expect(security.calls).toEqual([]);
  });

  it('reads the item, and reports a missing one as empty', async () => {
    const { security, keychain } = setup({ token: TOKEN });
    expect(await keychain.has()).toBe(true);
    expect(await keychain.read()).toBe(TOKEN);
    expect(security.calls.map((call) => call.args)).toEqual([['find-generic-password', '-s', KEYCHAIN_SERVICE], ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-w']]);
    const empty = setup();
    expect(await empty.keychain.has()).toBe(false);
    expect(await empty.keychain.read()).toBe('');
  });

  it('saves the token on standard input, never on the command line, and checks it was stored', async () => {
    const { security, keychain } = setup();
    await keychain.save(TOKEN);
    expect(security.token).toBe(TOKEN);
    expect(security.calls[0]).toEqual({ args: ['-i'], input: `add-generic-password -a "me" -s "${KEYCHAIN_SERVICE}" -w "${TOKEN}" -U\n` });
    expect(security.argv().join(' ')).not.toContain(TOKEN);
  });

  it.each(['has space', 'quo"te', 'back\\slash', 'new\nline', '', 'x'.repeat(1025)])('refuses a token that could break out of the command: %j', async (token) => {
    const { security, keychain } = setup();
    await expect(keychain.save(token)).rejects.toThrow('does not look like an API token');
    expect(security.calls).toEqual([]);
  });

  it('removes the item, and a missing item is not an error', async () => {
    const { security, keychain } = setup({ token: TOKEN });
    await keychain.remove();
    expect(security.token).toBeNull();
    await keychain.remove();
  });

  it('reports a failure by exit code, without the token', async () => {
    const { security, keychain } = setup({ token: TOKEN });
    security.failure = 51;
    await expect(keychain.read()).rejects.toThrow(`Could not read the "${KEYCHAIN_SERVICE}" keychain item (security exit 51).`);
    await expect(keychain.has()).rejects.toThrow('security exit 51');
    const error = await keychain.save(TOKEN).catch((caught) => caught);
    expect(error.message).toContain('Could not save');
    expect(error.message).not.toContain(TOKEN);
  });
});

describe('app settings', () => {
  it('finds the app data folder on each platform', () => {
    expect(appDataDirectory({ TIME_LOG_USER_DATA: '/tmp/data' }, 'darwin')).toBe('/tmp/data');
    expect(appDataDirectory({ HOME: '/home/me' }, 'darwin')).toBe('/home/me/Library/Application Support/Time Log');
    expect(appDataDirectory({ HOME: '/home/me' }, 'linux')).toBe('/home/me/.config/Time Log');
  });

  it('writes and reads the settings, and has none when the file is missing or broken', async () => {
    const file = path.join(folder, 'data', SETTINGS_FILE);
    const empty = { baseUrl: '', email: '', noteZone: '', jiraZone: '' };
    expect(await readAppSettings(file)).toEqual(empty);
    await writeAppSettings(file, { baseUrl: 'https://fake-jira.example', email: 'me@example.com', noteZone: '', jiraZone: 'America/Denver', token: TOKEN });
    expect(await readAppSettings(file)).toEqual({ baseUrl: 'https://fake-jira.example', email: 'me@example.com', noteZone: '', jiraZone: 'America/Denver' });
    expect(await fs.readFile(file, 'utf8')).not.toContain(TOKEN);
    expect(await appSettingsSource(file).read()).toMatchObject({ baseUrl: 'https://fake-jira.example' });
    await fs.writeFile(file, 'not json');
    expect(await readAppSettings(file)).toEqual(empty);
  });

  it('cleans up and checks what was typed', () => {
    expect(validateSettings({ baseUrl: ' https://fake-jira.example/ ', email: ' me@example.com ', noteZone: '', jiraZone: 'America/Denver' })).toEqual({
      values: { baseUrl: 'https://fake-jira.example', email: 'me@example.com', noteZone: '', jiraZone: 'America/Denver' },
      errors: {},
    });
    expect(validateSettings({}).errors).toEqual({ baseUrl: expect.stringContaining('Enter your Jira site'), email: expect.stringContaining('Enter the email') });
    expect(validateSettings({ baseUrl: 'http://fake-jira.example', email: 'nope', noteZone: 'Eastern' }).errors).toEqual({
      baseUrl: 'The site address must start with https://',
      email: 'That does not look like an email address.',
      noteZone: 'Unknown time zone "Eastern". Use a name like America/Detroit.',
    });
    expect(validateSettings({ baseUrl: 'your-site', email: 'me@example.com' }).errors.baseUrl).toContain('not a web address');
    expect(validateSettings({ baseUrl: 'https://me:secret@fake-jira.example', email: 'me@example.com' }).errors.baseUrl).toContain('plain site address');
  });
});

describe('planFingerprint', () => {
  const plan = (content) => planNotes([{ date: '2026-12-15', content }]);
  const site = { baseUrl: 'https://fake-jira.example', email: 'me@example.com' };

  it('is the same for the same plan and changes with the worklogs, the site or the account', () => {
    const base = planFingerprint(plan('# Tasks\n- IMAN-1 (09:00–10:00): Work'), site);
    expect(base).toMatch(/^[0-9a-f]{64}$/);
    expect(planFingerprint(plan('# Tasks\n- IMAN-1 (09:00–10:00): Work\n- Standup (10:00–10:15)'), site)).toBe(base);
    expect(planFingerprint(plan('# Tasks\n- IMAN-1 (09:00–10:15): Work'), site)).not.toBe(base);
    expect(planFingerprint(plan('# Tasks\n- IMAN-1 (09:00–10:00): Other'), site)).not.toBe(base);
    expect(planFingerprint(plan('# Tasks\n- IMAN-1 (09:00–10:00): Work'), { ...site, baseUrl: 'https://other.example' })).not.toBe(base);
    expect(planFingerprint(plan('# Tasks\n- IMAN-1 (09:00–10:00): Work'), { ...site, email: 'you@example.com' })).not.toBe(base);
  });
});
