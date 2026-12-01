// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createSpansStore, sanitizeDays } = require('../../electron/spans-store.cjs');
const { DatabaseSync } = require('node:sqlite');

let dir;
let file;
const stores = [];
const makeStore = (target = file) => { const store = createSpansStore(target); stores.push(store); return store; };
beforeEach(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'spans-store-')); file = path.join(dir, 'nested', 'spans.db'); });
afterEach(async () => { stores.splice(0).forEach((store) => store.close()); await fs.rm(dir, { recursive: true, force: true }); });

const day = [{ id: 'a', start: '09:00', end: '12:00' }];

describe('sanitizeDays', () => {
  it('drops malformed dates, rows and times', () => {
    expect(sanitizeDays({
      '2026-10-19': [{ id: 'a', start: '09:00', end: '12:00', extra: 1 }, { id: '', start: '09:00', end: '10:00' }, { id: 'b', start: '9am', end: '' }, null],
      'nope': day,
      '2026-10-20': 'not an array',
    })).toEqual({ '2026-10-19': [{ id: 'a', start: '09:00', end: '12:00' }] });
  });

  it('allows blank times (a cleared span)', () => {
    expect(sanitizeDays({ '2026-10-19': [{ id: 'a', start: '', end: '' }] })).toEqual({ '2026-10-19': [{ id: 'a', start: '', end: '' }] });
  });

  it.each([null, undefined, [], 'x', 4])('returns {} for %j', (value) => { expect(sanitizeDays(value)).toEqual({}); });
});

describe('createSpansStore', () => {
  it('loads {} when nothing has been saved', async () => {
    expect(await makeStore().load()).toEqual({});
  });

  it('round-trips data, creating the directory and a versioned database', async () => {
    const store = makeStore();
    await store.save({ '2026-10-19': day });
    expect(await store.load()).toEqual({ '2026-10-19': day });
    store.close();
    const db = new DatabaseSync(file);
    expect(db.prepare('PRAGMA user_version').get().user_version).toBe(1);
    expect(db.prepare('SELECT date, position, id, start_time, end_time FROM spans').all().map((row) => ({ ...row })))
      .toEqual([{ date: '2026-10-19', position: 0, id: 'a', start_time: '09:00', end_time: '12:00' }]);
    db.close();
  });

  it('persists across store instances (a relaunch)', async () => {
    await makeStore().save({ '2026-10-19': day });
    stores.splice(0).forEach((store) => store.close());
    expect(await makeStore().load()).toEqual({ '2026-10-19': day });
  });

  it('keeps span order within a day', async () => {
    const rows = [{ id: 'z', start: '13:00', end: '17:00' }, { id: 'a', start: '09:00', end: '12:00' }];
    const store = makeStore();
    await store.save({ '2026-10-19': rows });
    expect(await store.load()).toEqual({ '2026-10-19': rows });
  });

  it('replaces all data on save (removed days disappear)', async () => {
    const store = makeStore();
    await store.save({ '2026-10-19': day, '2026-10-20': day });
    await store.save({ '2026-10-20': day });
    expect(Object.keys(await store.load())).toEqual(['2026-10-20']);
  });

  it('applies concurrent saves in order', async () => {
    const store = makeStore();
    const saves = Array.from({ length: 20 }, (_, i) => store.save({ '2026-10-19': [{ id: `r${i}`, start: '09:00', end: '10:00' }] }));
    await Promise.all(saves);
    expect((await store.load())['2026-10-19'][0].id).toBe('r19');
  });

  it('keeps working after a failed save', async () => {
    const blocked = path.join(dir, 'blocker');
    await fs.writeFile(blocked, 'x');
    const bad = makeStore(path.join(blocked, 'spans.db'));
    await expect(bad.save({})).rejects.toThrow();
    await expect(bad.save({})).rejects.toThrow(); // still rejects cleanly rather than hanging
  });

  it('rolls back a failed save and leaves the previous data intact', async () => {
    const store = makeStore();
    await store.save({ '2026-10-19': day });
    // sanitizeDays keeps ids, so a duplicate id is fine; force a failure with an unbindable value instead
    const bad = { '2026-10-20': [{ id: 'x', start: '09:00', end: '10:00' }] };
    Object.defineProperty(bad['2026-10-20'][0], 'end', { get() { throw new Error('boom'); }, enumerable: true });
    await expect(store.save(bad)).rejects.toThrow('boom');
    expect(await store.load()).toEqual({ '2026-10-19': day });
  });

  it.each([
    ['text that is not a database', 'this is definitely not a sqlite file, just text padding '.repeat(20)],
  ])('moves aside a file with %s and starts empty', async (_name, contents) => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, contents);
    const store = makeStore();
    expect(await store.load()).toEqual({});
    await store.save({ '2026-10-19': day });
    const names = (await fs.readdir(path.dirname(file))).sort();
    expect(names).toHaveLength(2);
    expect(names[0]).toBe('spans.db');
    expect(names[1]).toMatch(/^spans\.db\.corrupt-\d+$/);
    expect(await fs.readFile(path.join(path.dirname(file), names[1]), 'utf8')).toBe(contents);
  });

  it('moves aside a database from a newer schema version', async () => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const future = new DatabaseSync(file);
    future.exec('PRAGMA user_version = 99');
    future.close();
    expect(await makeStore().load()).toEqual({});
    expect((await fs.readdir(path.dirname(file))).some((name) => name.startsWith('spans.db.corrupt-'))).toBe(true);
  });

  it('rethrows unexpected open errors instead of treating them as empty', async () => {
    await fs.mkdir(file, { recursive: true }); // a directory where the database should be
    await expect(makeStore().load()).rejects.toThrow();
  });
});

describe('importing the legacy spans.json', () => {
  const legacy = () => path.join(path.dirname(file), 'spans.json');
  const writeLegacy = async (contents) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(legacy(), contents); };

  it('imports existing hours once and keeps the JSON as a backup', async () => {
    await writeLegacy(JSON.stringify({ version: 1, days: { '2026-10-19': day, bogus: day } }));
    const store = makeStore();
    expect(await store.load()).toEqual({ '2026-10-19': day });
    expect((await fs.readdir(path.dirname(file))).sort()).toEqual(['spans.db', 'spans.json.migrated']);

    // later edits live in the database; the backup is never re-imported
    await store.save({});
    stores.splice(0).forEach((s) => s.close());
    expect(await makeStore().load()).toEqual({});
  });

  it('sets aside an unreadable legacy file and starts empty', async () => {
    await writeLegacy('{ not json');
    expect(await makeStore().load()).toEqual({});
    const names = await fs.readdir(path.dirname(file));
    expect(names.some((name) => /^spans\.json\.corrupt-\d+$/.test(name))).toBe(true);
  });

  it('ignores a legacy file once the database exists', async () => {
    const store = makeStore();
    await store.save({ '2026-10-20': day });
    stores.splice(0).forEach((s) => s.close());
    await writeLegacy(JSON.stringify({ version: 1, days: { '2026-10-19': day } }));
    expect(await makeStore().load()).toEqual({ '2026-10-20': day });
  });
});
