import fs from 'node:fs/promises';
import path from 'node:path';
import { NOTE_FILE } from '../lib/worklogs.js';

// Dated notes (YYYY-MM-DD.md) in the range, from the folder and its subfolders. Dot folders are skipped, as
// in the app's own note reader.
export async function findNotes(directory, from, to) {
  const found = [];
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory() && !entry.name.startsWith('.')) found.push(...await findNotes(fullPath, from, to));
    else if (entry.isFile() && NOTE_FILE.test(entry.name)) {
      const date = entry.name.slice(0, 10);
      if (date >= from && date <= to) found.push({ date, name: entry.name, path: fullPath, content: await fs.readFile(fullPath, 'utf8') });
    }
  }
  return found;
}
