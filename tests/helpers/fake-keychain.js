// A stand-in for macOS's `security` tool, for tests. It holds at most one item in memory and records every
// call, so a test can check what was asked and that a token was never put on a command line. Nothing here
// can reach the real keychain.
const SECURITY = '/usr/bin/security';
const NOT_FOUND = 44;
const ADD = /^add-generic-password -a "([^"]+)" -s "([^"]+)" -w "([^"]*)" -U\n$/;
const fail = (code) => Object.assign(new Error('security failed'), { code });

export function fakeSecurity({ token = null } = {}) {
  const security = {
    token,         // null when there is no item
    calls: [],     // { args, input } for every call
    failure: null, // set to an exit code to make every call fail with it
    // Every argument of every call, to assert a secret never appeared in one.
    argv: () => security.calls.flatMap((call) => call.args),
    async exec(file, args, { input = '' } = {}) {
      if (file !== SECURITY) throw new Error(`The fake keychain was asked to run ${file}`);
      security.calls.push({ args, input });
      if (security.failure !== null) throw fail(security.failure);
      if (args[0] === 'find-generic-password') {
        if (security.token === null) throw fail(NOT_FOUND);
        return { stdout: args.includes('-w') ? `${security.token}\n` : 'keychain: "login.keychain-db"\n' };
      }
      if (args[0] === 'delete-generic-password') {
        if (security.token === null) throw fail(NOT_FOUND);
        security.token = null;
        return { stdout: '' };
      }
      if (args[0] === '-i') {
        const match = ADD.exec(input);
        if (!match) throw fail(1);
        security.token = match[3];
        return { stdout: '' };
      }
      throw fail(1);
    },
  };
  return security;
}
