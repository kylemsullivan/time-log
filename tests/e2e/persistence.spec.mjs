import { test, expect, _electron as electron } from '@playwright/test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const root = path.resolve(import.meta.dirname, '../..');
let userData;

test.beforeEach(async () => { userData = await fs.mkdtemp(path.join(os.tmpdir(), 'time-log-e2e-')); });
test.afterEach(async () => { await fs.rm(userData, { recursive: true, force: true }); });

// Launches the app with the built renderer (dist/ via file://) with isolated user data.
async function launch() {
  const app = await electron.launch({ args: [root], env: { ...process.env, TIME_LOG_USER_DATA: userData, TIME_LOG_USE_DIST: '1' } });
  const page = await app.firstWindow();
  await page.getByRole('heading', { name: 'Time Log', exact: true }).waitFor();
  return { app, page };
}

const spansFile = () => path.join(userData, 'spans.db');
// Reads the saved spans straight from the SQLite file, shaped like { version, days }.
const readSpans = async () => {
  const db = new DatabaseSync(spansFile(), { readOnly: true });
  try {
    const days = {};
    for (const { date, id, start_time: start, end_time: end } of db.prepare('SELECT date, id, start_time, end_time FROM spans ORDER BY date, position').all()) {
      (days[date] ??= []).push({ id, start, end });
    }
    return { version: db.prepare('PRAGMA user_version').get().user_version, days };
  } finally {
    db.close();
  }
};
// For polling while the app is still writing: a missing/locked database counts as "no data yet".
const readSpansOrEmpty = () => readSpans().catch(() => ({ version: 0, days: {} }));

test('hours survive quitting and relaunching the app', async () => {
  let { app, page } = await launch();
  await expect(page.getByLabel('Monday Span 1 End Time')).toHaveValue('17:30');

  await page.getByLabel('Monday Span 1 Start Time').fill('09:00');
  await page.keyboard.press('Enter');
  await page.getByLabel('Monday Span 1 End Time').fill('12:00');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Add Monday Span' }).click();
  await page.getByLabel('Monday Span 2 End Time').fill('17:00');
  await page.keyboard.press('Enter');

  await expect.poll(async () => Object.values((await readSpansOrEmpty()).days)[0]?.[1]?.end).toBe('17:00');
  await app.close();

  const saved = await readSpans();
  expect(saved.version).toBe(1);
  const [[date, rows]] = Object.entries(saved.days);
  expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(rows.map(({ start, end }) => [start, end])).toEqual([['09:00', '12:00'], ['12:00', '17:00']]);

  ({ app, page } = await launch());
  await expect(page.getByLabel('Monday Span 1 Start Time')).toHaveValue('09:00');
  await expect(page.getByLabel('Monday Span 1 End Time')).toHaveValue('12:00');
  await expect(page.getByLabel('Monday Span 2 End Time')).toHaveValue('17:00');
  await expect(page.locator('.week-strip .week-stat strong')).toHaveText('44.00h'); // 8h edited Monday + four 9h placeholder weekdays
  await app.close();
});

test('a fresh install stores no spans until hours are edited', async () => {
  const { app, page } = await launch();
  await page.waitForTimeout(800);
  expect((await readSpansOrEmpty()).days).toEqual({});
  await expect(page.locator('.week-strip .week-stat strong')).toHaveText('45.00h'); // five default 9h weekdays
  await app.close();
});

test('removed edits go back to placeholders after relaunch', async () => {
  let { app, page } = await launch();
  await page.getByLabel('Monday Span 1 End Time').fill('12:00');
  await page.keyboard.press('Enter');
  await expect.poll(async () => Object.keys((await readSpansOrEmpty()).days).length).toBe(1);
  await page.getByLabel('Monday Span 1 End Time').fill('17:30');
  await page.keyboard.press('Enter'); // back to the placeholder value
  await expect.poll(async () => Object.keys((await readSpans()).days).length).toBe(0);
  await app.close();

  ({ app, page } = await launch());
  await expect(page.getByLabel('Monday Span 1 End Time')).toHaveValue('17:30');
  await app.close();
});

test('a corrupt spans database is set aside and the app still starts', async () => {
  await fs.writeFile(spansFile(), 'definitely not a database '.repeat(40));
  const { app, page } = await launch();
  await expect(page.getByLabel('Monday Span 1 End Time')).toHaveValue('17:30');
  await page.getByLabel('Monday Span 1 End Time').fill('12:00');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await readSpansOrEmpty()).version).toBe(1);
  const names = await fs.readdir(userData);
  expect(names.some((name) => name.startsWith('spans.db.corrupt-'))).toBe(true);
  await app.close();
});

test('hours from the old spans.json are imported on first launch', async () => {
  await fs.writeFile(path.join(userData, 'spans.json'), JSON.stringify({ version: 1, days: { '2025-03-03': [{ id: 'old', start: '10:00', end: '14:30' }] } }));
  const { app, page } = await launch();
  await page.getByLabel('Choose Week').fill('2025-03-03');
  await expect(page.getByLabel('Monday Span 1 Start Time')).toHaveValue('10:00');
  await expect(page.getByLabel('Monday Span 1 End Time')).toHaveValue('14:30');
  await app.close();
  expect((await fs.readdir(userData)).sort()).toEqual(expect.arrayContaining(['spans.db', 'spans.json.migrated']));
});

test('typed shorthand times are saved and the changes panel can collapse', async () => {
  const { app, page } = await launch();
  await page.getByLabel('Monday Span 1 Start Time').fill('930');
  await page.keyboard.press('Tab');
  await page.getByLabel('Monday Span 1 End Time').fill('5p');
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Monday Span 1 Start Time')).toHaveValue('09:30');
  await expect(page.getByLabel('Monday Span 1 End Time')).toHaveValue('17:00');
  await expect.poll(async () => Object.values((await readSpansOrEmpty()).days)[0]?.[0]?.end).toBe('17:00');

  await page.getByRole('button', { name: 'Hide Changes' }).click();
  await expect(page.getByText(/^Changes \(/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Show Changes' }).click();
  await expect(page.getByText('Changes (2)')).toBeVisible();
  await app.close();
});
