# Jira worklogs

Ticket time in the daily notes can be added to Jira as worklogs: one worklog per ticket per
day. This is plain code that reads the notes and calls the Jira Cloud REST API. No AI model is
involved.

There are two ways in, and only one of them can write:

| | **Submit to Jira** (in the app) | **`npm run jira`** (in a terminal) |
| --- | --- | --- |
| Shows | Every Jira call for the visible week: URL, headers and full JSON body | The plan for a date range, checked against Jira |
| Needs credentials | No | Yes, unless `--offline` |
| Contacts Jira | Never | Yes, unless `--offline` |
| Writes to Jira | Never | Only with `--submit` |

What a note has to look like is covered in [Daily note format](note-format.md).

## Setup

1. Create an API token at <https://id.atlassian.com/manage-profile/security/api-tokens>.
2. Store it in the macOS keychain, so it is never written to a file or your shell history. The
   command prompts for the token:

   ```sh
   security add-generic-password -a "$USER" -s time-log-jira -w
   ```

3. Add these to `~/.zshrc`, or run them in the terminal you will use:

   ```sh
   export JIRA_BASE_URL="https://your-site.atlassian.net"
   export JIRA_EMAIL="you@example.com"
   export JIRA_API_TOKEN="$(security find-generic-password -a "$USER" -s time-log-jira -w)"
   ```

The token is only ever sent to `JIRA_BASE_URL`, which must be `https`. It is never printed or
logged, and `.env` files are ignored by git. Do not put the token in this repository.

## Running it

```sh
npm run jira -- --offline                                    # check this week's notes; no Jira calls
npm run jira                                                 # dry run for this week: reads Jira, writes nothing
npm run jira -- --from 2026-12-14 --to 2026-12-20            # dry run for a date range
npm run jira -- --from 2026-12-14 --to 2026-12-20 --submit   # add the missing worklogs
npm run jira -- ~/notes --from 2026-12-14                    # another folder; --from alone runs through today
```

| Option | Meaning | Default |
| --- | --- | --- |
| `folder`, `--notes <dir>` | Notes folder | The folder chosen in the app |
| `--from <YYYY-MM-DD>` | First date | Monday of this week |
| `--to <YYYY-MM-DD>` | Last date | Sunday of this week, or today when only `--from` is given |
| `--offline` | Check the notes and print the plan without contacting Jira | Off |
| `--submit` | Add the worklogs that are missing | Off (dry run) |
| `--note-zone <zone>` | Time zone of the times in the notes | `TIME_LOG_NOTE_ZONE`, or `America/Detroit` |
| `--jira-zone <zone>` | Time zone of your Jira profile | `TIME_LOG_JIRA_ZONE`, or `America/Chicago` |
| `-h`, `--help` | Show the help text | |

A sensible order for a new week: `--offline` until the notes are clean, then a plain dry run
to compare with Jira, then `--submit`.

## What a run does

1. **Reads the notes** in the date range and builds the plan. If any note has a problem, it
   lists every problem with its file and line and stops. Nothing is sent for any day.
2. **Asks Jira who you are** (`GET /rest/api/3/myself`). The account id picks out your worklogs
   from everyone else's. If your Jira profile's time zone differs from `--jira-zone`, it says
   so.
3. **For each planned worklog, reads the ticket's existing worklogs** for that date
   (`GET /rest/api/3/issue/{key}/worklog`, following pages) and decides what to do.
4. **With `--submit`, adds the ones that are missing** (`POST /rest/api/3/issue/{key}/worklog`).
5. **Prints a summary**: added, skipped, conflicting and failed.

### Statuses

| Status | Meaning |
| --- | --- |
| `planned` | With `--offline`: the worklog the notes call for. Jira was not asked. |
| `add` | You have no worklog on that ticket for that date. `--submit` adds it. |
| `added` | With `--submit`: the worklog was added. |
| `skip` | Your worklogs on that ticket and date already total the same time. Nothing to do. |
| `conflict` | Your worklogs on that ticket and date total a different time. Reported and left alone. |
| `failed` | Jira could not be read or the worklog could not be added. The reason is shown. |
| `not a ticket` | A line in the Tasks section that is not a ticket line. Listed so you can see it was left out. |

### Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Done. |
| `1` | Something failed while talking to Jira. |
| `2` | The notes or the setup need fixing. Nothing was sent. |

## What goes into a worklog

| Field | Value |
| --- | --- |
| `timeSpentSeconds` | The ticket's blocks for the day, added up |
| `started` | A timestamp such as `2026-12-15T08:30:00.000-0500` (see below) |
| `comment` | The line's description, as Atlassian Document Format. Backtick spans become inline code. |

No estimate option is sent, so Jira applies its own default adjustment to the remaining
estimate.

### Time zones and the start time

Times in the notes are read in the note zone (`America/Detroit` by default). The UTC offset is
worked out for each date with a time zone library, so daylight saving is handled.

Jira shows a worklog on a date according to your Jira profile's time zone
(`America/Chicago` by default). A block at `00:00` in Detroit is 23:00 the day before in
Chicago, which would put the worklog on the wrong day. So a worklog's start time is **the first
block that is still on the note's date in the Jira zone**.

For `IMAN-9500 (00:00–01:00, 08:30–09:00)` on 2026-12-15 that is 08:30, and the worklog is
still 90 minutes long. If no block qualifies, the plan prints a warning and uses the earliest
block.

## Safety

- **Dry run by default.** Nothing is written without `--submit`.
- **Safe to run twice.** Before adding, each ticket's worklogs are read and matched on your
  account, the ticket, and the date in the note zone. A second run adds nothing.
- **Never edits or deletes.** The only write is adding a worklog. A conflicting worklog is
  reported and left as it is.
- **All or nothing on the notes.** One bad line anywhere in the range stops the run before any
  call to Jira.
- **Uncertain failures are checked, not repeated.** If an add times out, the connection drops
  or Jira returns a 5xx, the ticket's worklogs are read again before any retry, so a request
  that did go through is not sent twice. An add is tried at most three times.
- **Rate limits are respected.** On a 429 the command waits for the `Retry-After` time (up to
  five minutes, at most five times) and then sends the same request again.
- **Requests time out after 30 seconds.** Reads are retried up to three times with a growing
  pause.
- **The token stays out of the output.** Printed requests show `Authorization: Basic <redacted>`.

## The preview in the app

**Submit to Jira**, beside the tracked total, opens a window for the visible week:

- a line per day with its worklogs and anything left out,
- any warnings about start times,
- every call a run would make, in order: one to find your account, then for each worklog a read
  of what is already logged and the add that follows only when nothing is,
- a copy button on each call, and **Copy All**.

It uses the default time zones and shows `{JIRA_BASE_URL}` in place of your site. If the week's
notes have problems, it lists them instead of the calls. There is no send button: to act on the
plan, run the command it shows.

## Troubleshooting

| You see | Likely cause |
| --- | --- |
| `Set JIRA_BASE_URL, JIRA_EMAIL, JIRA_API_TOKEN first` | The variables are not set in this terminal. Open a new one after editing `~/.zshrc`, or use `--offline`. |
| A 401 | The email or token is wrong, or the token was revoked. |
| A 403 | Your account cannot log work on that ticket. |
| A 404 on one ticket | The key does not exist or you cannot see it. Check the key in the note. |
| `conflict` on a ticket | You already logged a different amount that day. Fix it in Jira or in the note; the command will not change it. |
| A warning that your Jira profile zone differs | Pass `--jira-zone` with the zone shown, or set `TIME_LOG_JIRA_ZONE`. |
| Problems listed in notes you did not mean to include | Narrow the range with `--from` and `--to`. |

## Testing without Jira

No test can reach a real Jira site. See [Development](development.md#tests-never-touch-jira).
