#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DateTime } from 'luxon';
import { formatDuration } from '../src/lib/time-log.js';
import { DEFAULT_JIRA_ZONE, DEFAULT_NOTE_ZONE, formatError, isValidZone } from '../src/lib/worklogs.js';
import { createJiraClient } from '../src/jira/client.js';
import { appSettingsSource, ENV_NAMES, envSource, keychainSource, readEnvFile, resolveFields } from '../src/jira/credentials.js';
import { addMissing, checkPlan, countStatus, readPlan, SignInError } from '../src/jira/engine.js';
import { createKeychain, KEYCHAIN_SERVICE, systemExec } from '../src/jira/keychain.js';
import { appDataDirectory, SETTINGS_FILE } from '../src/jira/settings.js';

// Submits the ticket time in Obsidian daily notes to Jira as worklogs. A dry run unless --submit is given.
// This file is the command's options and its printing; the run itself is in src/jira, shared with the app.
// Exit codes: 0 done, 1 something failed while talking to Jira, 2 the notes or the setup need fixing.

const HELP = `Usage: npm run jira -- [folder] [options]

Plans one Jira worklog per ticket per day from the "# Tasks" section of daily notes (YYYY-MM-DD.md).
Prints the plan and sends nothing unless --submit is given.

  folder, --notes <dir>   Notes folder. Default: the folder chosen in the Time Log app.
  --from <YYYY-MM-DD>     First date. Default: Monday of this week.
  --to <YYYY-MM-DD>       Last date. Default: Sunday of this week, or today when only --from is given.
  --offline               Check the notes and print the plan without contacting Jira.
  --submit                Add the worklogs that are missing. Never edits or deletes.
  --note-zone <zone>      Time zone of the times in the notes. Default: TIME_LOG_NOTE_ZONE or ${DEFAULT_NOTE_ZONE}.
  --jira-zone <zone>      Time zone of your Jira profile. Default: TIME_LOG_JIRA_ZONE or ${DEFAULT_JIRA_ZONE}.
  -h, --help              Show this help.

Jira settings. For each one, the first place that has it wins:
  Site and email   JIRA_BASE_URL and JIRA_EMAIL in the shell, then in .env (copy .env.example to .env),
                   then the Jira settings saved in the Time Log app.
  API token        JIRA_API_TOKEN in the shell or .env, then the macOS keychain item "${KEYCHAIN_SERVICE}".
Setup, note format and safety rules: docs/jira-worklogs.md and docs/note-format.md.`;

const OPTIONS = {
  notes: { type: 'string' },
  from: { type: 'string' },
  to: { type: 'string' },
  offline: { type: 'boolean', default: false },
  submit: { type: 'boolean', default: false },
  'note-zone': { type: 'string' },
  'jira-zone': { type: 'string' },
  help: { type: 'boolean', short: 'h', default: false },
};

// A problem with how the command was called (`usage`) or with its setup. Either way it exits with 2.
class UsageError extends Error {
  constructor(message, { usage = true } = {}) { super(message); this.usage = usage; }
}

// The notes folder chosen in the app, so the command can default to the same one.
async function savedNotesDirectory(env) {
  try { return JSON.parse(await fs.readFile(path.join(appDataDirectory(env), 'notes-directory.json'), 'utf8')).directory || null; } catch { return null; }
}

function readDate(value, flag) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !DateTime.fromISO(value).isValid) throw new UsageError(`${flag} must be a date like 2026-12-15, not "${value}".`);
  return value;
}

// `settings` are the values found in the shell, `.env` and the app's settings; an option given here wins.
async function readOptions(argv, env, now, loadSettings) {
  let parsed;
  try { parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true }); } catch (error) { throw new UsageError(error.message); }
  const { values, positionals } = parsed;
  if (values.help) return { help: true };
  if (positionals.length > 1) throw new UsageError('Give one notes folder.');
  if (values.submit && values.offline) throw new UsageError('--submit and --offline cannot be used together.');
  const settings = await loadSettings();
  const noteZone = values['note-zone'] || settings.values.noteZone || DEFAULT_NOTE_ZONE;
  const jiraZone = values['jira-zone'] || settings.values.jiraZone || DEFAULT_JIRA_ZONE;
  for (const zone of [noteZone, jiraZone]) if (!isValidZone(zone)) throw new UsageError(`Unknown time zone "${zone}". Use a name like America/Detroit.`);
  if (values.to && !values.from) throw new UsageError('Give --from along with --to.');
  const today = DateTime.fromMillis(now(), { zone: noteZone });
  const from = values.from ? readDate(values.from, '--from') : today.startOf('week').toISODate();
  let to;
  if (values.to) to = readDate(values.to, '--to');
  else if (values.from) to = today.toISODate() > from ? today.toISODate() : from;
  else to = today.startOf('week').plus({ days: 6 }).toISODate();
  if (to < from) throw new UsageError(`--to (${to}) is before --from (${from}).`);
  const notes = values.notes || positionals[0] || await savedNotesDirectory(env);
  if (!notes) throw new UsageError('No notes folder. Pass one, or choose it in the Time Log app first.');
  return { ...values, notes: path.resolve(notes), from, to, noteZone, jiraZone, settings };
}

const hours = (seconds) => formatDuration(seconds / 60);
const STATUS_WIDTH = 'not a ticket'.length;
const STATUS_NOTES = {
  skip: () => 'already logged',
  conflict: (item) => `Jira already has ${hours(item.existingSeconds)} from you; left alone`,
  failed: (item) => item.detail,
  added: (item) => item.detail,
};

function printPlan(plan, items, print) {
  const byWorklog = new Map(items.map((item) => [item.worklog, item]));
  for (const day of plan.days) {
    if (!day.worklogs.length && !day.skipped.length) continue;
    print('');
    print(`${day.date} ${DateTime.fromISO(day.date).toFormat('ccc')}  ${formatDuration(day.minutes)}`);
    for (const worklog of day.worklogs) {
      const item = byWorklog.get(worklog);
      const note = STATUS_NOTES[item.status]?.(item);
      print(`  ${item.status.padEnd(STATUS_WIDTH)} ${worklog.ticket.padEnd(11)} ${formatDuration(worklog.minutes).padStart(6)}  from ${worklog.startedTime}  ${worklog.comment}${note ? `  [${note}]` : ''}`);
    }
    for (const line of day.skipped) print(`  ${'not a ticket'.padEnd(STATUS_WIDTH)} ${line.text}`);
  }
  if (plan.warnings.length) {
    print('');
    print('Warnings:');
    for (const warning of plan.warnings) print(`  ${warning}`);
  }
}

const defaultSleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// What to do about each setting that is missing, in the order the variables are named.
function setupHelp(missing, keychain) {
  const lines = [];
  const siteAndEmail = missing.filter((name) => name !== ENV_NAMES.token);
  if (siteAndEmail.length) lines.push(`  ${siteAndEmail.join(', ')}: copy .env.example to .env and fill ${siteAndEmail.length === 1 ? 'it' : 'them'} in, or set ${siteAndEmail.length === 1 ? 'it' : 'them'} in the app's Jira settings.`);
  if (missing.includes(ENV_NAMES.token)) {
    lines.push(keychain?.available
      ? `  ${ENV_NAMES.token}: store it in the keychain with  security add-generic-password -a "$USER" -s ${keychain.service} -w`
      : `  ${ENV_NAMES.token}: set it in the shell or in .env. There is no macOS keychain here.`);
  }
  lines.push('  Details: docs/jira-worklogs.md');
  return lines;
}

// `envFile`, `keychain` and `appSettings` are off unless given, so only the real command (below) reads a
// `.env`, the keychain or the app's saved settings. Tests pass their own.
export async function run({ argv = [], env = {}, print = console.log, printError = console.error, fetch = globalThis.fetch, sleep = defaultSleep, now = Date.now, envFile = null, keychain = null, appSettings = false } = {}) {
  let sources = [];
  const loadSettings = async () => {
    let fileEnv = {};
    if (envFile) { try { fileEnv = await readEnvFile(envFile); } catch (error) { throw new UsageError(error.message, { usage: false }); } }
    sources = [envSource('the environment', env), envSource('.env', fileEnv)];
    return resolveFields(['baseUrl', 'email', 'noteZone', 'jiraZone'], appSettings ? [...sources, appSettingsSource(path.join(appDataDirectory(env), SETTINGS_FILE))] : sources);
  };
  let options;
  try { options = await readOptions(argv, env, now, loadSettings); } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    printError(error.message);
    if (error.usage) printError('Run with --help for usage.');
    return 2;
  }
  if (options.help) { print(HELP); return 0; }
  const { noteZone, jiraZone, settings } = options;

  let notes;
  let plan;
  try { ({ notes, plan } = await readPlan({ directory: options.notes, from: options.from, to: options.to, noteZone, jiraZone })); } catch (error) {
    printError(`Could not read the notes folder ${options.notes}: ${error.message}`);
    return 2;
  }
  print(`Notes: ${options.notes}`);
  print(`Dates: ${options.from} to ${options.to} (${notes.length} note${notes.length === 1 ? '' : 's'}). Times are ${noteZone}; Jira profile is ${jiraZone}.`);

  if (plan.errors.length) {
    printError('');
    printError(`${plan.errors.length} problem${plan.errors.length === 1 ? '' : 's'} in the notes. Nothing was sent to Jira.`);
    for (const error of plan.errors) printError(`  ${formatError(error).replace('\n', '\n  ')}`);
    return 2;
  }

  if (options.offline) {
    printPlan(plan, plan.worklogs.map((worklog) => ({ worklog, status: 'planned' })), print);
    print('');
    print(`Offline check: ${plan.worklogs.length} worklog${plan.worklogs.length === 1 ? '' : 's'} planned, ${hours(plan.worklogs.reduce((sum, worklog) => sum + worklog.timeSpentSeconds, 0))}. Jira was not contacted.`);
    return 0;
  }

  // The token is looked for last, and the keychain only when the shell and `.env` do not have it. While the
  // site or the email is still missing, the keychain is asked whether it has a token, not for the token.
  let token = { values: {}, origin: {} };
  const missing = ['baseUrl', 'email'].filter((field) => !settings.values[field]).map((field) => ENV_NAMES[field]);
  try {
    if (!missing.length) token = await resolveFields(['token'], [...sources, keychainSource(keychain)]);
    else if ((await resolveFields(['token'], sources)).values.token || await keychain?.has()) token.values.token = 'present';
  } catch (error) {
    printError(error.message);
    return 2;
  }
  if (!token.values.token) missing.push(ENV_NAMES.token);
  if (missing.length) {
    printError(`Set ${missing.join(', ')} first, or use --offline to check the notes only.`);
    for (const line of setupHelp(missing, keychain)) printError(line);
    return 2;
  }
  let client;
  try { client = createJiraClient({ baseUrl: settings.values.baseUrl, email: settings.values.email, token: token.values.token, noteZone, fetch, sleep, now }); } catch (error) {
    printError(error.message);
    return 2;
  }
  print(`Jira: ${settings.values.baseUrl} as ${settings.values.email}. Token from ${token.origin.token}.`);

  let me;
  let items;
  try { ({ me, items } = await checkPlan(plan, { client })); } catch (error) {
    if (!(error instanceof SignInError)) throw error;
    printError(error.message);
    return 1;
  }
  if (me.timeZone && me.timeZone !== jiraZone) plan.warnings.push(`Your Jira profile time zone is ${me.timeZone}, not ${jiraZone}. Pass --jira-zone ${me.timeZone} if that is right.`);
  printPlan(plan, items, print);
  const count = (status) => countStatus(items, status);

  if (!options.submit) {
    print('');
    print(`Dry run: ${count('add')} to add, ${count('skip')} already logged, ${count('conflict')} conflicting, ${count('failed')} failed. Nothing was sent. Add --submit to write.`);
    return count('failed') ? 1 : 0;
  }

  print('');
  await addMissing(items, {
    client,
    accountId: me.accountId,
    noteZone,
    sleep,
    onItem: (item) => {
      const note = STATUS_NOTES[item.status]?.(item);
      print(`${item.status.padEnd(STATUS_WIDTH)} ${item.worklog.date} ${item.worklog.ticket} ${formatDuration(item.worklog.minutes)}${note ? `  [${note}]` : ''}`);
    },
  });
  print('');
  print(`Done: ${count('added')} added, ${count('skip')} skipped, ${count('conflict')} conflicting, ${count('failed')} failed.`);
  return count('failed') ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // The real command is the only caller that reads the repo's `.env`, the keychain and the app's settings.
  const envFile = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.env');
  process.exitCode = await run({ argv: process.argv.slice(2), env: process.env, envFile, keychain: createKeychain({ exec: systemExec }), appSettings: true });
}
