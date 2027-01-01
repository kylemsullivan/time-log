import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isValidZone } from '../lib/worklogs.js';

// The app's Jira settings: the site, the email and the two time zones, in `jira-settings.json` in the app's
// data folder. Nothing secret is kept here. The API token is in the keychain (see keychain.js).

export const SETTINGS_FILE = 'jira-settings.json';
const SETTING_FIELDS = ['baseUrl', 'email', 'noteZone', 'jiraZone'];

// Where the Electron app keeps its data, so the command can find the same settings and notes folder.
export function appDataDirectory(env = {}, platform = process.platform) {
  if (env.TIME_LOG_USER_DATA) return env.TIME_LOG_USER_DATA;
  const home = env.HOME || os.homedir();
  if (platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'Time Log');
  if (platform === 'win32') return path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Time Log');
  return path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'Time Log');
}

const text = (value) => (typeof value === 'string' ? value.trim() : '');

// The saved settings as strings, with '' for anything missing. A missing or unreadable file is no settings.
export async function readAppSettings(file) {
  let saved = {};
  try { saved = JSON.parse(await fs.readFile(file, 'utf8')) ?? {}; } catch { /* not set up yet */ }
  return Object.fromEntries(SETTING_FIELDS.map((field) => [field, text(saved[field])]));
}

// Cleans up what was typed and says what is wrong with it: { values, errors: { field: message } }.
export function validateSettings(input = {}) {
  const values = Object.fromEntries(SETTING_FIELDS.map((field) => [field, text(input[field])]));
  values.baseUrl = values.baseUrl.replace(/\/+$/, '');
  const errors = {};
  let url = null;
  try { url = new URL(values.baseUrl); } catch { /* reported below */ }
  if (!values.baseUrl) errors.baseUrl = 'Enter your Jira site, like https://your-site.atlassian.net';
  else if (!url) errors.baseUrl = 'That is not a web address. It should look like https://your-site.atlassian.net';
  else if (url.protocol !== 'https:') errors.baseUrl = 'The site address must start with https://';
  else if (url.username || url.password || url.search || url.hash) errors.baseUrl = 'Use the plain site address, like https://your-site.atlassian.net';
  if (!values.email) errors.email = 'Enter the email you sign in to Atlassian with.';
  else if (!/^\S+@\S+$/.test(values.email)) errors.email = 'That does not look like an email address.';
  for (const field of ['noteZone', 'jiraZone']) if (values[field] && !isValidZone(values[field])) errors[field] = `Unknown time zone "${values[field]}". Use a name like America/Detroit.`;
  return { values, errors };
}

export async function writeAppSettings(file, values) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, `${JSON.stringify(Object.fromEntries(SETTING_FIELDS.map((field) => [field, text(values[field])])), null, 2)}\n`, 'utf8');
}
