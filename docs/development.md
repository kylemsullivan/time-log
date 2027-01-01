# Development

How to run, test, package and change Time Log. For how the code fits together, see
[Architecture](architecture.md).

## Requirements

- **Node** with the built-in `node:sqlite` module. Node 24 or newer is a safe choice; the
  project is developed on Node 26.
- **npm.** Dependencies are installed with `npm install`.
- **macOS** for packaging. The app itself is not tied to macOS, but the packaging script and
  the keychain setup in [Jira worklogs](jira-worklogs.md) are.

## Commands

| Command | What it does |
| --- | --- |
| `npm install` | Install dependencies |
| `npm run dev` | Start the Vite dev server on `127.0.0.1:5173` and open Electron against it, with hot reload |
| `npm run build` | Build the renderer into `dist/` |
| `npm start` | Open Electron without starting Vite (it expects the dev server unless `TIME_LOG_USE_DIST=1`) |
| `npm run rebuild` | Build the renderer and package the macOS app as a ZIP in `release/` |
| `npm run package:mac` | Alias for `npm run rebuild` |
| `npm run jira` | The Jira worklog command. See [Jira worklogs](jira-worklogs.md). |
| `npm test` | Unit and integration tests (Vitest) |
| `npm run test:unit` | Unit tests only |
| `npm run test:e2e` | Build the renderer, then drive the real Electron app (Playwright) |
| `npm run test:all` | `npm test`, then `npm run test:e2e` |

`npm run dev` uses your real data folder. To try something without touching your hours, point
it somewhere else:

```sh
TIME_LOG_USER_DATA="$(mktemp -d)" npm run dev
```

## Environment variables

| Variable | Read by | Effect |
| --- | --- | --- |
| `TIME_LOG_USER_DATA` | App, `npm run jira` | Folder for `spans.db` and `notes-directory.json`, in place of Electron's default |
| `TIME_LOG_USE_DIST` | App | `1` makes an unpackaged Electron load the built `dist/` in place of the Vite dev server |
| `TIME_LOG_NO_KEYCHAIN` | App | `1` leaves the keychain out of the app, so it can neither read nor save a Jira token. The end-to-end tests set it. |
| `JIRA_BASE_URL` | `npm run jira` | Your Jira site, `https://your-site.atlassian.net` |
| `JIRA_EMAIL` | `npm run jira` | The Atlassian account email |
| `JIRA_API_TOKEN` | `npm run jira` | The API token, for a machine without the macOS keychain. Otherwise leave it unset and keep the token in the keychain. |
| `TIME_LOG_NOTE_ZONE` | `npm run jira` | Default for `--note-zone` |
| `TIME_LOG_JIRA_ZONE` | `npm run jira` | Default for `--jira-zone` |
| `TIME_LOG_E2E_SCREENSHOT` | End-to-end tests | A path to save a screenshot of the Jira window; a second one of its settings is saved beside it |

The five `JIRA_` and `TIME_LOG_..._ZONE` names can also go in a `.env` file at the repo root:
copy `.env.example`. The shell wins over `.env`, and `.env` wins over the Jira settings saved
in the app. Only `npm run jira` reads `.env`; the app does not. See
[Jira worklogs](jira-worklogs.md#where-each-setting-is-looked-for).

## Packaging

```sh
npm run rebuild
```

This builds the renderer and packages Electron for macOS with `electron-builder`. The result
is `release/Time Log-<version>-<architecture>-mac.zip`, for example
`release/Time Log-0.2.0-arm64-mac.zip`. The build is ad-hoc signed (`identity: "-"`), so it is
meant for your own machine.

An installed copy keeps running its own code until you replace it. After changing how spans
are stored or read, rebuild and reinstall before using the installed app on the same data.

## Tests

| Layer | Folder | Covers |
| --- | --- | --- |
| Unit | `tests/unit` | `src/lib` (time parsing, typed shorthand, spans, import and export, dates, grouping, the worklog parser and planner), the SQLite store against a temp folder, the Jira client, and the Jira settings sources and keychain |
| Integration | `tests/integration` | The React hooks and the whole `App` in jsdom with a fake `window.timeLog`, the IPC handlers in `electron/main.cjs` against a mocked Electron, the Jira handlers in `electron/jira-ipc.cjs`, and `npm run jira` end to end |
| End to end | `tests/e2e` | The real Electron app with a throwaway `TIME_LOG_USER_DATA`: editing hours, quitting and relaunching, recovery from a corrupt database, the `spans.json` import, and the Jira preview and settings on a note read from disk |

- Vitest runs in jsdom by default. Tests that need Node (the store, the IPC handlers, the Jira
  code and command) start with `// @vitest-environment node`.
- End-to-end tests run one at a time against the built `dist/`, which is why `npm run test:e2e`
  builds first.
- Tests that touch files use temp folders. None reads your notes or your `spans.db`.

### Tests never touch Jira or the keychain

- The Jira client takes `fetch` as an argument. Tests pass the in-memory Jira in
  `tests/helpers/fake-jira.js`, which keeps worklogs in memory, pages its results, and can be
  told to fail the next request in a chosen way (a timeout, a dropped connection, a 503, a 429,
  or a failure after the worklog was in fact saved).
- `tests/setup.js` replaces the global `fetch` with one that throws, so any code path that
  reached for the real network would fail the test.
- The keychain code takes the function that runs `security` as an argument and has no default.
  Tests pass the stand-in in `tests/helpers/fake-keychain.js`, which holds one item in memory
  and records every call, so a test can also check that a token was never on a command line.
- `run()` in the command reads a `.env`, the keychain and the app's saved settings only when
  its caller passes them. The real command does; a test passes its own in a temp folder.
- The end-to-end test for the Jira window records every request the page makes and fails if
  any is not one of the app's own files. It launches the app with `TIME_LOG_NO_KEYCHAIN=1`, so
  the app has no token and nothing it could sign in with.

Never run `--submit`, or **Add** in the app, against a real Jira site as part of testing.

## Making a change

1. **Put logic in `src/lib`.** Those modules are pure: no React, no Electron, no file access.
   They are the easiest place to test and both the app and the command can use them.
2. **Keep the renderer away from the machine.** Anything that needs a file, a dialog or the
   database goes through a new IPC channel in `electron/main.cjs`, exposed by name in
   `electron/preload.cjs`. Add a case to `tests/integration/main-ipc.test.js`.
3. **Keep Jira out of the renderer.** Requests are sent from `src/jira`, run by the command or
   by the app's main process. The renderer passes a week and is never given the token, a URL to
   call or a request to send. Anything new that reaches outside (the network, the keychain, a
   file of settings) takes what it calls as an argument, so tests can pass a stand-in.
4. **Treat the note readers differently.** A change to what counts as ticket time has to be
   made deliberately in the lenient reader (`src/lib/time-log.js`), the strict one
   (`src/lib/worklogs.js`), or both. Update [Daily note format](note-format.md) to match.
5. **Changing the database schema** means bumping `VERSION` in `electron/spans-store.cjs` and
   adding a migration. An older app treats a newer database as unreadable and sets it aside.
6. **Test it.** Add unit tests for logic and an `App` integration test for behavior a user
   would see. Run `npm run test:all` before calling it done.
7. **Update the docs** in the same change: the page under `docs/` that covers the area, and the
   README if the summary there is affected.
8. **Bump the version and add a changelog entry.** [GIT_COMMITS.md](../GIT_COMMITS.md#version-and-changelog)
   says how to choose between major, minor and patch.

## Conventions

- **Commits, branches and pull requests** follow [GIT_COMMITS.md](../GIT_COMMITS.md):
  `TYPE: Message in Title Case`, no ticket required, lowercase kebab-case branch names, and a
  version bump with a changelog entry for every change that lands on `main`.
- **Code style** follows what is there: ES modules, small pure functions, a comment where the
  reason is not obvious from the code.
- **Time values** are `HH:MM` strings in 24-hour form and minutes of the day as numbers. Dates
  are `YYYY-MM-DD` strings. Time zone work uses Luxon and is confined to the Jira code
  (`src/lib/worklogs.js`, `src/jira` and `cli/jira-worklogs.mjs`).
- **Never commit personal data or credentials.** `.gitignore` covers database files, the
  default export names, `jira-settings.json` and `.env` files. `.env.example` is the one
  exception: it is committed, and it must only ever hold empty values and comments.
