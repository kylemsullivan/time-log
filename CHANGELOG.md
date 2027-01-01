# Changelog

What changed in each version of Time Log. Versions follow semantic versioning: major for a
breaking change, minor for a new feature, patch for anything else. How a version is chosen is
in [GIT_COMMITS.md](GIT_COMMITS.md#version-and-changelog).

## 0.2.0 - 2026-12-31

### Added

- **Jira worklogs.** `npm run jira` plans one worklog per ticket per day from the Tasks section
  of your daily notes. It is a dry run by default, `--offline` checks the notes without
  contacting Jira, and `--submit` adds the worklogs that are missing. It never edits or deletes
  a worklog, and running it twice adds nothing.
- **Submit to Jira preview.** A button beside the tracked total shows the exact Jira requests
  for the visible week, ready to copy. It sends nothing.
- **Spans that end at midnight.** An end of `00:00` now means midnight at the end of that day,
  so `22:45 – 00:00` is 1.25h. Pick it from the end list or type `0`, `00:00` or `24:00`.
- **No note flag.** A past weekday with no daily note is marked in its day row, as is a weekend
  day with hours and no note. It is usually a holiday.
- **Documentation.** A `docs/` folder with a user guide and pages on the note format, Jira
  worklogs, data storage, architecture and development.
- **Git conventions for this repo** in `GIT_COMMITS.md`: no ticket required, lowercase
  kebab-case branch names, and a version bump with a changelog entry for every change.
- This changelog.

### Changed

- Import and export read and write spans that end at midnight with their real length.
- The README is now an overview that links to the pages under `docs/`.
- `package.json` sets `"type": "module"`, and `luxon` is a new dependency for time zones.

### Fixed

- Ticket ranges that run past midnight, such as `22:45–00:00`, are now counted in the review
  panel. They were ignored before.
- Notes with CRLF line endings or a byte-order mark are now read correctly.
- Two end-to-end tests that matched both the worked and the tracked total now pass.

### Upgrade notes

- Rebuild and reinstall the packaged app before using it on the same data. A copy from 0.1.0
  reads a span that ends at `00:00` as zero length.

## 0.1.0 - 2026-12-03

The first version, built up between October and December 2026.

### Added

- Weekly timesheet with one or more worked spans per day, Monday to Sunday.
- Obsidian daily notes read from a chosen folder, with a sidebar of years, months, weeks and
  days.
- Typed time entry (`9`, `930`, `5p`) and a list of 15-minute slots.
- Undo and redo for every edit, with a Changes panel that can be collapsed.
- Import and export of hours as CSV, Markdown or JSON.
- Review panel with hours per ticket per day, a tracked total, and boxes for worked time that
  no ticket line accounts for.
- Worked hours saved automatically to a local SQLite database, with a one-time import of the
  earlier `spans.json`.
- macOS packaging with `npm run rebuild`.
