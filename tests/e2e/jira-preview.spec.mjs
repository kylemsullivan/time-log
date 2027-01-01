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

test('Submit to Jira previews the calls for the week and sends nothing', async () => {
  const app = await electron.launch({ args: [root], env: { ...process.env, TIME_LOG_USER_DATA: userData, TIME_LOG_USE_DIST: '1' } });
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
  await expect(dialog).toContainText('Preview only. Nothing is sent to Jira from this window.');
  await expect(dialog).toContainText('5 calls');
  await expect(dialog.locator('.jira-call pre').first()).toContainText('GET {JIRA_BASE_URL}/rest/api/3/myself');

  const add = dialog.getByRole('region', { name: `${monday} IMAN-9500: add worklog` }).locator('pre');
  await expect(add).toContainText('POST {JIRA_BASE_URL}/rest/api/3/issue/IMAN-9500/worklog');
  await expect(add).toContainText('"timeSpentSeconds": 5400');
  await expect(add).toContainText(`"started": "${monday}T08:30:00.000-0`);
  await expect(dialog.getByRole('region', { name: `${monday} IMAN-21: add worklog` })).toContainText('"timeSpentSeconds": 4500');
  await expect(dialog).toContainText('Standup (09:30–09:45)');

  if (process.env.TIME_LOG_E2E_SCREENSHOT) await page.screenshot({ path: process.env.TIME_LOG_E2E_SCREENSHOT });

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect(outside).toEqual([]);
  await app.close();
});
