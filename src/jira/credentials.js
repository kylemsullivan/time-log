import fs from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { readAppSettings } from './settings.js';

// Where the Jira settings come from. A caller lists its sources in order and the first one that has a value
// for a field wins. The command lists the shell, `.env`, the app's settings and the keychain; the app lists
// its settings and the keychain.

// The name each field has as an environment variable, in the shell or in `.env`.
export const ENV_NAMES = {
  baseUrl: 'JIRA_BASE_URL',
  email: 'JIRA_EMAIL',
  token: 'JIRA_API_TOKEN',
  noteZone: 'TIME_LOG_NOTE_ZONE',
  jiraZone: 'TIME_LOG_JIRA_ZONE',
};

// Reads a `.env` file into an object. No file is fine and gives {}. A file that cannot be read is an error
// that names the path and never the contents.
export async function readEnvFile(file) {
  let content;
  try { content = await fs.readFile(file, 'utf8'); } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw new Error(`Could not read ${file} (${error.code ?? 'unknown error'}).`);
  }
  return parseEnv(content);
}

const trimmed = (value) => (typeof value === 'string' ? value.trim() : '');

// A source is { name, read }, where read() returns some of the fields. Only the names in ENV_NAMES are taken
// from an environment, so a `.env` cannot change anything else about a run.
export const envSource = (name, env = {}) => ({ name, read: () => Object.fromEntries(Object.entries(ENV_NAMES).map(([field, variable]) => [field, trimmed(env[variable])])) });
export const appSettingsSource = (file) => ({ name: 'the app settings', read: () => readAppSettings(file) });
export const keychainSource = (keychain) => ({ name: 'the keychain', read: async () => ({ token: keychain?.available ? await keychain.read() : '' }) });

// Fills each wanted field from the first source that has it. A source is not read at all once every field is
// filled, which is what keeps the keychain untouched when the token is already in the environment.
export async function resolveFields(fields, sources) {
  const values = {};
  const origin = {};
  for (const source of sources) {
    if (fields.every((field) => values[field])) break;
    const found = (await source.read()) ?? {};
    for (const field of fields) {
      if (!values[field] && trimmed(found[field])) { values[field] = trimmed(found[field]); origin[field] = source.name; }
    }
  }
  return { values, origin, missing: fields.filter((field) => !values[field]) };
}
