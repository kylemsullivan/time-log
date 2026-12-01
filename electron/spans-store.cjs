const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const VERSION = 1; // SQLite user_version: bump with a migration when the schema changes
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const isTime = (value) => value === '' || (typeof value === 'string' && TIME.test(value));
const SQLITE_CORRUPT = 11;
const SQLITE_NOTADB = 26;

// Returns clean { date: [{ id, start, end }] }, dropping anything malformed instead of failing the whole save.
function sanitizeDays(days) {
  const clean = {};
  if (!days || typeof days !== 'object' || Array.isArray(days)) return clean;
  for (const [date, rows] of Object.entries(days)) {
    if (!DATE.test(date) || !Array.isArray(rows)) continue;
    clean[date] = rows
      .filter((row) => row && typeof row.id === 'string' && row.id && isTime(row.start) && isTime(row.end))
      .map(({ id, start, end }) => ({ id, start, end }));
  }
  return clean;
}

const moveAside = (file) => fs.renameSync(file, `${file}.corrupt-${Date.now()}`);

function insertDays(db, days) {
  const insert = db.prepare('INSERT INTO spans (date, position, id, start_time, end_time) VALUES (?, ?, ?, ?, ?)');
  for (const [date, rows] of Object.entries(days)) {
    rows.forEach((row, position) => insert.run(date, position, row.id, row.start, row.end));
  }
}

// Reads the pre-SQLite spans.json next to the database, if there is one, so upgrading keeps existing hours.
function readLegacyJson(legacyPath) {
  let text;
  try {
    text = fs.readFileSync(legacyPath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || parsed.version !== 1) throw new Error('Unsupported spans file');
    return sanitizeDays(parsed.days);
  } catch {
    moveAside(legacyPath); // unreadable: set it aside like a corrupt database, start empty
    return null;
  }
}

function openDatabase(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const db = new DatabaseSync(filePath);
  try {
    const { user_version: version } = db.prepare('PRAGMA user_version').get();
    if (version > VERSION) throw Object.assign(new Error('Unsupported spans database'), { errcode: SQLITE_CORRUPT });
    if (version === VERSION) return { db };

    // Fresh database: create the schema and import any legacy JSON in one transaction.
    const legacyPath = filePath.replace(/\.db$/, '.json');
    const legacy = legacyPath === filePath ? null : readLegacyJson(legacyPath);
    db.exec('BEGIN');
    try {
      db.exec(`CREATE TABLE spans (
        date TEXT NOT NULL,
        position INTEGER NOT NULL,
        id TEXT NOT NULL,
        start_time TEXT NOT NULL,
        end_time TEXT NOT NULL,
        PRIMARY KEY (date, position)
      ) WITHOUT ROWID`);
      if (legacy) insertDays(db, legacy);
      db.exec(`PRAGMA user_version = ${VERSION}`);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return { db, migrated: legacy ? legacyPath : null };
  } catch (error) {
    db.close();
    throw error;
  }
}

// Persists worked spans in a SQLite database (node:sqlite, no native module to rebuild).
// Each save is one transaction, so a crash can't leave a half-written week. A file that isn't a usable
// database is moved aside rather than overwritten.
function createSpansStore(filePath) {
  let db;

  function open() {
    if (db) return db;
    let opened;
    try {
      opened = openDatabase(filePath);
    } catch (error) {
      if (error.errcode !== SQLITE_CORRUPT && error.errcode !== SQLITE_NOTADB) throw error;
      moveAside(filePath);
      opened = openDatabase(filePath);
    }
    db = opened.db;
    if (opened.migrated) {
      try { fs.renameSync(opened.migrated, `${opened.migrated}.migrated`); } catch { /* the import is already committed; leaving the old file is harmless */ }
    }
    return db;
  }

  async function load() {
    const rows = open().prepare('SELECT date, id, start_time, end_time FROM spans ORDER BY date, position').all();
    const days = {};
    for (const { date, id, start_time: start, end_time: end } of rows) (days[date] ??= []).push({ id, start, end });
    return sanitizeDays(days);
  }

  async function save(days) {
    const clean = sanitizeDays(days);
    const database = open();
    database.exec('BEGIN');
    try {
      database.exec('DELETE FROM spans');
      insertDays(database, clean);
      database.exec('COMMIT');
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
  }

  function close() {
    db?.close();
    db = undefined;
  }

  return { load, save, close };
}

module.exports = { createSpansStore, sanitizeDays, VERSION };
