# User guide

How to use the Time Log app. For setup and running it from source, see
[Development](development.md).

## The window

| Area | What it is for |
| --- | --- |
| Left sidebar | Every year, month, week and day that has a note or hours, with totals. Click a week to open it, or a day to jump to its row. |
| Header | **Change** picks the notes folder. **Import**, the format list and **Export** move hours in and out of files. |
| Week strip | The arrows and the **Week of** date move between weeks. **WORKED** is the week's total of entered hours. |
| 1. Enter your worked hours | One row per day, Monday to Sunday, with that day's spans. |
| 2. Review your time logs | What the notes say for the week, set against the hours you entered. |
| Changes panel (right) | Every edit this session, with undo and redo. |

## First run

1. Click **Change** and choose your Obsidian vault or the folder that holds your daily notes.
   Subfolders are searched, and folders whose names start with a dot are skipped. The choice is
   remembered.
2. Pick a week. The date control snaps to that week's Monday.
3. Enter the hours you worked each day.
4. Read the review panel to see what the notes account for.

The app reads any Markdown file with a date in its name (`2026-10-19.md`,
`2026-10-19 standup.md`). It never writes to your notes. See
[Daily note format](note-format.md) for what it reads inside a note.

## Entering time

Each day has one or more spans. A start and an end are plain text boxes, so you can type and
Tab straight through a day. Focusing a box also opens a list of 15-minute slots; the end list
shows how long the span would be.

| Typed | Becomes |
| --- | --- |
| `9`, `09`, `9:00` | `09:00` |
| `930`, `0930`, `9:30` | `09:30` |
| `1415` | `14:15` |
| `9a`, `9am` | `09:00` |
| `5p`, `5 pm` | `17:00` |
| `12:30pm` | `12:30` |
| `12a` / `12p` | `00:00` / `12:00` |

- Bare numbers are 24-hour: `5` is `05:00`. Type `5p` for the afternoon.
- A time is saved when you leave the box or press Enter. Escape discards what you typed.
- Text that is not a time snaps back to the previous value. So does an edit that would make a
  span end at or before its start, or overlap the span before or after it.
- The **+** under a day adds a span that starts where the last one ended. The bin deletes a
  span; deleting a day's only span clears it to a blank row.

### Ending a span at midnight

A span stays on one day. To end one at midnight, pick the last entry in the end list, or type
`0`, `00:00` or `24:00`. As an end time, `00:00` means midnight at the end of that day, so
`22:45 – 00:00` is 1.25h. As a start time it is still the start of the day.

Work that runs past midnight goes on two days: the first ends at `00:00` and the next starts
at `00:00`. A span added after one that runs to midnight has no times to choose from, because
the day is full.

### Placeholders and cleared days

- A weekday you have not touched shows a placeholder span of `08:30 – 17:30` (9.00h). Weekend
  days start empty.
- A placeholder counts toward **WORKED** while you are looking at that week, but it is not
  saved and not exported. It appears only for weeks you open.
- To record that you did not work on a weekday, delete its span. The blank row is saved, so
  the day stays at 0.00h.
- A day you set to exactly `08:30 – 17:30` is indistinguishable from the placeholder. It
  shows the same hours, but it is not saved or exported either.

### The "No note" flag

A day is marked **No note** when it has no daily note and is either:

- a weekday up to and including today, with or without hours, or
- a weekend day up to today that has hours.

This is usually a holiday. Hover over the flag for detail: on a day that still shows the
placeholder it says so and suggests deleting the span. Days in the future are not flagged, and
nothing is flagged until a notes folder is chosen. In the sidebar the flag appears on flagged
days that have hours.

## The review panel

The panel lists each day of the week whose note has ticket time. For each day:

- **Ticket hours.** One line per ticket with its total for the day, then the day's tracked
  total, then what you entered as worked (`9.00h worked (08:30–17:30)`).
- **Unaccounted time.** A box for each stretch of worked time that no ticket line covers, such
  as `13:15–14:00  0.75h`. No boxes means every worked minute is on a ticket.
- **The note.** The full text of the day's note, with a copy button.

**TRACKED** in the panel heading is the week's total ticket time. Compare it with **WORKED**
in the week strip.

**Refresh** re-reads the notes folder. Use it after editing a note in Obsidian.

**Submit to Jira** opens the week's Jira worklogs. It starts as a preview that sends nothing.
Once you have entered your site, email and API token under the gear (**Jira Settings**), you
can **Check Against Jira** to see what is already logged, then **Add** the worklogs that are
missing. Nothing is added until you confirm, and existing worklogs are never edited or deleted.
See [Jira worklogs](jira-worklogs.md#in-the-app).

The panel is forgiving about how ticket time is written, and the Jira planner is not. The
differences are listed in [Daily note format](note-format.md).

## The sidebar

The sidebar lists every date that has a note or saved hours, grouped by year, month and week,
with each day's and week's worked total. Clicking a day opens its week, scrolls to its row,
highlights it briefly and puts the cursor in its first time box.

A day's total comes from saved hours, so a weekday that only has a placeholder shows 0.00h
there until you open its week.

## Undo and redo

Every change to a span is listed in the **Changes** panel.

| Action | How |
| --- | --- |
| Undo the latest change | `Cmd+Z` (`Ctrl+Z`), the panel's undo button, or Edit > Undo |
| Redo | `Shift+Cmd+Z` (`Ctrl+Y`), the panel's redo button, or Edit > Redo |
| Undo or redo one specific change | The button on that entry |
| Remove an undone entry from the list | Its bin button, available one second after the undo |
| Hide or show the panel | The button at the top of the panel. The choice is remembered. |

The list keeps the last 150 changes and is cleared when you quit. Your hours themselves are
saved; only the history is not.

## Import and export

**Export** writes your hours to a file in the format chosen in the list beside it. **Import**
reads a file back.

| Format | Export writes | Import accepts |
| --- | --- | --- |
| CSV | `date,start,end,hours`, one row per span | `date`, `start` and `end` columns in any order, extra columns ignored. A file with no header row is read as date, start, end. |
| Markdown | A `# Time Log` table of Date, Start, End and Hours | That table, or a draft in the form `*2026-10-19*` followed by `**8.00h worked (09:00-17:00)**` |
| JSON | `{ "version": 1, "days": { "2026-10-19": [{ "start", "end" }] } }` | The same shape, or the `days` object on its own |

- Only days you have edited are exported. Placeholders are left out.
- Imported times may use the typing shorthand (`9`, `5p`). An end of `00:00` or `24:00` is
  midnight at the end of the day.
- Rows with an invalid date, an unreadable time, or an end at or before the start are skipped.
- Importing **replaces** each day that appears in the file and leaves other days alone. Each
  replaced day is one entry in the Changes panel, so an import can be undone day by day.
- Files over 5 MB are refused. The format is chosen by the file's extension, and by its
  contents when the extension does not say.

Import reads this app's own formats. A time-clock export with different columns (a US-style
date and time in one cell, or breaks in a separate column) has to be converted to
`date,start,end` first.

## Messages you may see

| Message | What to do |
| --- | --- |
| Could not read the selected folder | Check the folder still exists and you have access, or pick another with **Change**. |
| Could not load saved hours | Saving is switched off until a load succeeds, so nothing is overwritten. Quit and reopen; see [Data storage](data-storage.md) if it persists. |
| Could not save hours | Your edits are still on screen. Check disk space and permissions on the data folder. |
| No time spans found | The imported file had no row with a valid date, start and end. |
| That file is too large to import | The limit is 5 MB. |

## The `/time-log` Claude skill

A separate Claude skill named `/time-log` builds a weekly log by assigning worked hours to
tickets, meetings and other work from notes, calendar and Jira. It is not part of this app: it
is not bundled with it and the app never invokes it. Time Log itself only adds up what the
notes already say.
