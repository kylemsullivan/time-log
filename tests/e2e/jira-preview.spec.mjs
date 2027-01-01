import { test, expect, _electron as electron } from '@playwright/test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const pad = (value) => String(value).padStart(2, '0');
const iso = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
// Monday of the current week, which is the week the app opens on.
const monday = (() => { const date = new Date(); date.setDate(date.getDate() - ((date.getDay() + 6) % 7)); return iso(date); })();

let userData;

test.beforeEach(async () => {
  userData = await fs.mkdtemp(path.join(os.tmpdir(), 'time-log-e2e-'));
  const vault = path.join(userData, 'vault', monday.slice(0, 4));
  await fs.mkdir(vault, { recursive: true });
  await fs.writeFile(path.join(userData, 'notes-directory.json'), JSON.stringify({ directory: path.join(userData, 'vault') }));
  // A CRLF note that starts with a byte-order mark, to cover both through the real file reader.
  await fs.writeFile(path.join(vault, `${monday}.md`), `\uFEFF${[
    '# Tasks', '',
    '- IMAN-9500 (00:00–01:00, 08:30–09:00): Analyze & Summarize Code, `Video` Tutorials',
    '- IMAN-21 (22:45–00:00): Write Guide',
    '- Standup (09:30–09:45)',
    '-', '',
    '# PRs', '', '- IMAN-6859', '',
  ].join('\r\n')}`);
});
test.afterEach(async () => { await fs.rm(userData, { recursive: true, force: true }); });

// TIME_LOG_NO_KEYCHAIN keeps the real keychain out of the app, so this test cannot read or change a real
// token, and with no token the app cannot send anything to Jira.
test('Submit to Jira previews the week, opens Jira settings and sends nothing', async () => {
  const app = await electron.launch({ args: [root], env: { ...process.env, TIME_LOG_USER_DATA: userData, TIME_LOG_USE_DIST: '1', TIME_LOG_NO_KEYCHAIN: '1' } });
  const page = await app.firstWindow();
  await page.getByRole('heading', { name: 'Time Log', exact: true }).waitFor();

  // Any request that is not the app's own files would be a call out of the app.
  const outside = [];
  page.on('request', (request) => { if (!request.url().startsWith('file://')) outside.push(request.url()); });

  // The review panel reads the note: 1.50h, plus the 75 minutes that run to midnight.
  await expect(page.locator('.ticket-hours')).toContainText('IMAN-9500');
  await expect(page.locator('.ticket-hours li', { hasText: 'IMAN-21' })).toContainText('1.25h');

  await page.getByRole('button', { name: 'Submit to Jira' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Preview: nothing is sent. This is what a run would add.');
  await expect(dialog.getByRole('button', { name: 'Check Against Jira' })).toHaveCount(0);
  await expect(dialog).toContainText('5 calls');
  await expect(dialog.locator('.jira-call pre').first()).toContainText('GET {JIRA_BASE_URL}/rest/api/3/myself');

  const add = dialog.getByRole('region', { name: `${monday} IMAN-9500: add worklog` }).locator('pre');
  await expect(add).toContainText('POST {JIRA_BASE_URL}/rest/api/3/issue/IMAN-9500/worklog');
  await expect(add).toContainText('"timeSpentSeconds": 5400');
  await expect(add).toContainText(`"started": "${monday}T08:30:00.000-0`);
  await expect(dialog.getByRole('region', { name: `${monday} IMAN-21: add worklog` })).toContainText('"timeSpentSeconds": 4500');
  await expect(dialog).toContainText('Standup (09:30–09:45)');

  if (process.env.TIME_LOG_E2E_SCREENSHOT) await page.screenshot({ path: process.env.TIME_LOG_E2E_SCREENSHOT });

  // Jira settings: the site and email are saved to the app's data folder. With no keychain the token box is
  // off, so the app still has nothing it could sign in with and offers no check.
  await dialog.getByRole('button', { name: 'Jira Settings' }).first().click();
  await expect(dialog.getByLabel('API token')).toBeDisabled();
  await dialog.getByLabel('Jira site').fill('http://fake-jira.example');
  await dialog.getByLabel('Email').fill('me@example.com');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByRole('alert')).toContainText('The site address must start with https://');
  await dialog.getByLabel('Jira site').fill('https://fake-jira.example');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByRole('status')).toContainText('Saved.');
  expect(JSON.parse(await fs.readFile(path.join(userData, 'jira-settings.json'), 'utf8'))).toEqual({ baseUrl: 'https://fake-jira.example', email: 'me@example.com', noteZone: '', jiraZone: '' });
  if (process.env.TIME_LOG_E2E_SCREENSHOT) await page.screenshot({ path: process.env.TIME_LOG_E2E_SCREENSHOT.replace(/(\.\w+)?$/, '-settings$1') });
  await dialog.getByRole('button', { name: 'Back to Worklogs' }).click();
  await expect(dialog.locator('.jira-call pre').first()).toContainText('GET https://fake-jira.example/rest/api/3/myself');
  await expect(dialog.getByRole('button', { name: 'Check Against Jira' })).toHaveCount(0);

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect(outside).toEqual([]);
  await app.close();
});
