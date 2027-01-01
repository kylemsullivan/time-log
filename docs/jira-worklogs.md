# Jira worklogs

Ticket time in the daily notes can be added to Jira as worklogs: one worklog per ticket per
day. This is plain code that reads the notes and calls the Jira Cloud REST API. No AI model is
involved.

There are two ways in. They run the same code (`src/jira`) and follow the same rules:

| | **Submit to Jira** (in the app) | **`npm run jira`** (in a terminal) |
| --- | --- | --- |
| Covers | The visible week | Any date range |
| Contacts Jira | Only when you choose **Check Against Jira** or **Add** | Yes, unless `--offline` |
| Writes to Jira | Only after a check, when you choose **Add** and confirm | Only with `--submit` |
| Site and email come from | **Jira Settings** in the app | The shell, then `.env`, then the app's settings |
| API token comes from | The keychain item `time-log-jira` | `JIRA_API_TOKEN` in the shell or `.env`, then the same keychain item |

What a note has to look like is covered in [Daily note format](note-format.md).

## Setup

You need three things: your Jira site, your Atlassian email and an API token. The site and
email are not secret. The token is, and it is kept in the macOS keychain, not in a file.

### 1. Create an API token

Go to <https://id.atlassian.com/manage-profile/security/api-tokens> and choose **Create API
token**. Do not choose "Create API token with scopes": that kind only works through a
different address. Tokens expire, and the page shows when.

### 2. Store the token

Either way below writes the same keychain item, `time-log-jira`, and the app and the command
both read it. Do one of them once.

- **In the app:** open **Submit to Jira**, click the gear (**Jira Settings**), paste the token
  into **API token** and **Save**. The box is empty again afterwards: the app never shows a
  saved token.
- **In a terminal:** this prompts for the token, so it never lands in your shell history.

  ```sh
  security add-generic-password -a "$USER" -s time-log-jira -w
  ```

The item is read through macOS's own `security` tool, so you are not asked for your login
password, and rebuilding the app does not change that. Keep in mind what that means: any
program running as you can read the item the same way. It is protected from a stray commit, a
backup of the project folder or a shared screen, not from software already on your account.

To remove it, use **Remove Token** in Jira Settings or:

```sh
security delete-generic-password -s time-log-jira
```

On a machine without the macOS keychain, the app cannot save a token. The command still works
with `JIRA_API_TOKEN` set in the shell or in `.env`.

### 3. Give it your site and email

- **In the app:** the same **Jira Settings** form. They are saved to `jira-settings.json` in
  the app's data folder (see [Data storage](data-storage.md)). **Test Connection** signs in
  and shows the account name Jira returns.
- **For the command:** copy the example file and fill in the two values. `.env` is ignored by
  git; `.env.example` says where to find each value.

  ```sh
  cp .env.example .env
  ```

If you have filled in the app's settings, the command uses them and you can skip `.env`.

### Where each setting is looked for

The first place that has a value wins.

| Setting | The command looks in | The app looks in |
| --- | --- | --- |
| Site (`JIRA_BASE_URL`) | The shell, `.env`, the app's settings | Its settings |
| Email (`JIRA_EMAIL`) | The shell, `.env`, the app's settings | Its settings |
| API token (`JIRA_API_TOKEN`) | The shell, `.env`, the keychain item | The keychain item |
| Notes time zone (`TIME_LOG_NOTE_ZONE`) | `--note-zone`, the shell, `.env`, the app's settings, then `America/Detroit` | Its settings, then `America/Detroit` |
| Jira time zone (`TIME_LOG_JIRA_ZONE`) | `--jira-zone`, the shell, `.env`, the app's settings, then `America/Chicago` | Its settings, then `America/Chicago` |

- Only those five names are read from `.env`. It cannot change anything else about a run.
- The keychain is not touched when the token is already in the shell or `.env`, and never with
  `--offline`.
- The token is only ever sent to your Jira site, which must be `https`. It is never printed or
  logged. When the command contacts Jira it prints which site and email it is using and where
  the token came from, for example `Token from the keychain.`

## In the app

**Submit to Jira**, beside the tracked total, opens a window for the visible week.

1. **It opens as a preview.** A line per day with its worklogs and anything left out, any
   warnings about start times, and every call a run would make, each with a copy button. This
   is built in the window and contacts nothing. If the week's notes have problems, it lists
   them instead.
2. **Check Against Jira** (shown once Jira Settings has a site, an email and a token) reads
   what you have already logged and marks each worklog. It writes nothing.
3. **Add N Worklogs** appears when the check found worklogs to add. It asks once more, naming
   the count, the hours, the site and the account. Only **Yes, Add** sends anything.
4. Each worklog shows its result as it lands, and the window stays open until they are all in.

What the app guarantees on top of the [safety rules](#safety) below:

- **The window never holds the token and never makes a request.** It sends only the week to
  the app's main process, which reads the notes from your saved folder, builds the plan and
  makes the calls. After a check, the list you see is the one the main process built.
- **An add needs a check of the same week, and each check allows one add.**
- **An add is refused if anything changed since the check**: a note, the site, the email or a
  time zone. Nothing is sent, and you check again.
- **Jira is read again just before adding**, so time you logged in the meantime is skipped,
  not logged twice.
- **One run at a time.**

## Running the command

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
| `--note-zone <zone>` | Time zone of the times in the notes | See the table above |
| `--jira-zone <zone>` | Time zone of your Jira profile | See the table above |
| `-h`, `--help` | Show the help text | |

A sensible order for a new week: `--offline` until the notes are clean, then a plain dry run
to compare with Jira, then `--submit`.

## What a run does

1. **Reads the notes** in the date range and builds the plan. If any note has a problem, it
   lists every problem with its file and line and stops. Nothing is sent for any day.
2. **Asks Jira who you are** (`GET /rest/api/3/myself`). The account id picks out your worklogs
   from everyone else's. If your Jira profile's time zone differs from the one in use, it says
   so.
3. **For each planned worklog, reads the ticket's existing worklogs** for that date
   (`GET /rest/api/3/issue/{key}/worklog`, following pages) and decides what to do.
4. **When told to add, adds the ones that are missing**
   (`POST /rest/api/3/issue/{key}/worklog`): with `--submit` in the command, or after **Add**
   and its confirmation in the app.
5. **Shows a summary**: added, skipped, conflicting and failed.

### Statuses

| Command | App | Meaning |
| --- | --- | --- |
| `planned` | (the preview) | The worklog the notes call for. Jira was not asked. |
| `add` | To add | You have no worklog on that ticket for that date. An add will add it. |
| `added` | Added | The worklog was added. |
| `skip` | Already logged | Your worklogs on that ticket and date already total the same time. Nothing to do. |
| `conflict` | Jira has … from you; left alone | Your worklogs on that ticket and date total a different time. Reported and left alone. |
| `failed` | The reason | Jira could not be read or the worklog could not be added. |
| `not a ticket` | Not a ticket | A line in the Tasks section that is not a ticket line. Listed so you can see it was left out. |

### Exit codes of the command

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
still 90 minutes long. If no block qualifies, the plan shows a warning and uses the earliest
block.

Your profile's zone is under **Time zone** at
<https://id.atlassian.com/manage-profile/account-preferences>. **Test Connection** in the app
and a dry run of the command both tell you when it differs from the one in use.

## Safety

- **Nothing is written without being asked twice.** The command is a dry run without
  `--submit`. The app adds only after a check, **Add** and a confirmation.
- **Safe to run twice.** Before adding, each ticket's worklogs are read and matched on your
  account, the ticket, and the date in the note zone. A second run adds nothing.
- **Never edits or deletes.** The only write is adding a worklog. A conflicting worklog is
  reported and left as it is.
- **All or nothing on the notes.** One bad line anywhere in the range stops the run before any
  call to Jira.
- **Uncertain failures are checked, not repeated.** If an add times out, the connection drops
  or Jira returns a 5xx, the ticket's worklogs are read again before any retry, so a request
  that did go through is not sent twice. An add is tried at most three times.
- **Rate limits are respected.** On a 429 the run waits for the `Retry-After` time (up to
  five minutes, at most five times) and then sends the same request again.
- **Requests time out after 30 seconds.** Reads are retried up to three times with a growing
  pause.
- **The token stays out of sight.** It is never in a message, a log or the app's window.
  Printed requests show `Authorization: Basic <redacted>`. When the app saves it, the token is
  handed to the `security` tool on its input, not on its command line.

## Troubleshooting

| You see | Likely cause |
| --- | --- |
| `Set JIRA_BASE_URL, JIRA_EMAIL first` | The command found no site or email. Copy `.env.example` to `.env` and fill them in, set them in the app's Jira Settings, or use `--offline`. |
| `Set JIRA_API_TOKEN first` | No token in the shell, `.env` or the keychain. Store one as in [Setup](#2-store-the-token). |
| No **Check Against Jira** button | Jira Settings is missing the site, the email or the token. Open the gear. |
| A 401 | The email or token is wrong, the token expired or it was revoked. Create a new one and store it again. |
| A 403 | Your account cannot log work on that ticket. |
| A 404 on one ticket | The key does not exist or you cannot see it. Check the key in the note. |
| `conflict`, or "Jira has … from you; left alone" | You already logged a different amount that day. Fix it in Jira or in the note; it will not be changed for you. |
| A warning that your Jira profile zone differs | Set the Jira time zone in Jira Settings, or pass `--jira-zone` or set `TIME_LOG_JIRA_ZONE` for the command. |
| "The notes or the Jira settings changed since the check" | Something changed between the check and the add, so nothing was added. Check again. |
| `Could not read the "time-log-jira" keychain item` | macOS refused the lookup, for example because the keychain is locked. Unlock it and try again. |
| macOS asks for your password when the token is read | The item was created some other way, such as in Keychain Access. Remove it and store it again as in [Setup](#2-store-the-token). |
| Problems listed in notes you did not mean to include | Narrow the range with `--from` and `--to`. |

## Testing without Jira

No test can reach a real Jira site or a real keychain. See
[Development](development.md#tests-never-touch-jira-or-the-keychain).
