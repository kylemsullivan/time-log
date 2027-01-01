import { execFile } from 'node:child_process';
import os from 'node:os';

// The Jira API token lives in one macOS keychain item, shared by the command and the app. It is read and
// written through macOS's own `security` tool, whose signature never changes, so a rebuilt app is not asked
// for the login password again. The token is never put on a command line: it is written on the tool's
// standard input, and nothing here puts it in an error message.

export const KEYCHAIN_SERVICE = 'time-log-jira';
const SECURITY = '/usr/bin/security';
const NOT_FOUND = 44;
const MAX_TOKEN_LENGTH = 1024;
// Printable ASCII without spaces, double quotes or backslashes: nothing that could end the quoted value.
const SAFE_TOKEN = /^[!#-[\]-~]+$/;
const SAFE_NAME = /^[\w.@-]+$/;

// Runs a program with no shell, writing `input` to its standard input. A failure carries only the exit
// code, never the program's output.
export function systemExec(file, args, { input = '' } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile(file, args, { timeout: 15_000, windowsHide: true }, (error, stdout) => {
      if (error) reject(Object.assign(new Error(`${file} failed`), { code: error.code ?? error.signal ?? 'unknown' }));
      else resolve({ stdout });
    });
    child.stdin?.on('error', () => {});
    child.stdin?.end(input);
  });
}

// `exec` has no default on purpose: only the two entry points (the command and the app) pass the real one,
// so a test can never reach the real keychain by accident.
export function createKeychain({ exec, platform = process.platform, account = os.userInfo().username, service = KEYCHAIN_SERVICE } = {}) {
  const available = platform === 'darwin' && typeof exec === 'function';
  const requireAvailable = () => { if (!available) throw new Error('The macOS keychain is not available here.'); };
  const failure = (action, error) => new Error(`Could not ${action} the "${service}" keychain item (security exit ${error?.code ?? 'unknown'}).`);

  return {
    available,
    service,
    // Whether the item exists. Asks for its attributes only, so the token is not read.
    async has() {
      if (!available) return false;
      try { await exec(SECURITY, ['find-generic-password', '-s', service]); return true; } catch (error) {
        if (error?.code === NOT_FOUND) return false;
        throw failure('look up', error);
      }
    },
    // The token, or '' when there is no item.
    async read() {
      if (!available) return '';
      try { return (await exec(SECURITY, ['find-generic-password', '-s', service, '-w'])).stdout.replace(/\r?\n$/, ''); } catch (error) {
        if (error?.code === NOT_FOUND) return '';
        throw failure('read', error);
      }
    },
    // Adds the item, or replaces its token, then reads it back to be sure that is what was stored.
    async save(token) {
      requireAvailable();
      if (typeof token !== 'string' || !SAFE_TOKEN.test(token) || token.length > MAX_TOKEN_LENGTH) throw new Error('That does not look like an API token: it has a space, a quote, a backslash or another character a token never has. Copy it again from Atlassian.');
      if (!SAFE_NAME.test(account)) throw new Error('The keychain item could not be saved because the macOS user name has an unexpected character.');
      try { await exec(SECURITY, ['-i'], { input: `add-generic-password -a "${account}" -s "${service}" -w "${token}" -U\n` }); } catch (error) { throw failure('save', error); }
      if (await this.read() !== token) throw new Error(`The "${service}" keychain item does not hold the token that was just saved. Remove it and try again.`);
    },
    async remove() {
      requireAvailable();
      try { await exec(SECURITY, ['delete-generic-password', '-s', service]); } catch (error) {
        if (error?.code !== NOT_FOUND) throw failure('remove', error);
      }
    },
  };
}
