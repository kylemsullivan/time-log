// An in-memory Jira for tests, reached through a stand-in `fetch`. It implements the three endpoints the
// worklog client uses, including pagination and the started-time window, and can be told to misbehave.
// Nothing here can reach a real site.
export const FAKE_BASE_URL = 'https://fake-jira.example';
export const FAKE_EMAIL = 'me@example.com';
export const FAKE_TOKEN = 'fake-token-never-real';
export const FAKE_ENV = { JIRA_BASE_URL: FAKE_BASE_URL, JIRA_EMAIL: FAKE_EMAIL, JIRA_API_TOKEN: FAKE_TOKEN };

const STARTED = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}[+-]\d{4}$/;
const startedMs = (started) => Date.parse(started.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
const timeout = () => Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });

export function fakeJira({ accountId = 'me', timeZone = 'America/Chicago', issues = ['IMAN-9500'], pageSize = 5000 } = {}) {
  const jira = {
    accountId,
    issues: new Set(issues),
    worklogs: [],   // { issue, author: { accountId }, started, timeSpentSeconds, comment }
    requests: [],   // { method, path, query, body } for every request received
    faults: [],     // consumed in order by the first request each one matches
    pageSize,
    // mode: 'timeout' | 'timeout-after-save' | 'dropped' | 503 | '503-after-save' | 429 (uses retryAfter)
    failNext(method, mode, { path = '', retryAfter = '7' } = {}) { jira.faults.push({ method, mode, path, retryAfter }); },
    seed(issue, started, timeSpentSeconds, author = accountId) { jira.issues.add(issue); jira.worklogs.push({ issue, author: { accountId: author }, started, timeSpentSeconds }); },
    posts: () => jira.requests.filter((request) => request.method === 'POST'),
    async fetch(url, init = {}) {
      const { pathname, searchParams, origin } = new URL(url);
      if (origin !== FAKE_BASE_URL) throw new Error(`The fake Jira was asked for ${origin}`);
      const method = init.method ?? 'GET';
      const body = init.body ? JSON.parse(init.body) : undefined;
      jira.requests.push({ method, path: pathname, query: Object.fromEntries(searchParams), body, headers: init.headers });
      if (init.headers?.Authorization !== `Basic ${Buffer.from(`${FAKE_EMAIL}:${FAKE_TOKEN}`).toString('base64')}`) return json(401, { errorMessages: ['Client must be authenticated to access this resource.'] });

      const faultIndex = jira.faults.findIndex((fault) => fault.method === method && pathname.includes(fault.path));
      const fault = faultIndex < 0 ? null : jira.faults.splice(faultIndex, 1)[0];
      if (fault?.mode === 'timeout') throw timeout();
      if (fault?.mode === 'dropped') throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
      if (fault?.mode === 429) return json(429, { errorMessages: ['Rate limit exceeded.'] }, { 'Retry-After': fault.retryAfter });
      if (fault?.mode === 503) return json(503, { errorMessages: ['Service unavailable.'] });

      let response;
      if (method === 'GET' && pathname === '/rest/api/3/myself') response = json(200, { accountId, timeZone, displayName: 'Test User' });
      else {
        const issue = /^\/rest\/api\/3\/issue\/([^/]+)\/worklog$/.exec(pathname)?.[1];
        if (!issue) response = json(404, { errorMessages: ['Not found.'] });
        else if (!jira.issues.has(issue)) response = json(404, { errorMessages: ['Issue does not exist or you do not have permission to see it.'] });
        else if (method === 'GET') {
          const after = Number(searchParams.get('startedAfter') ?? -Infinity);
          const before = Number(searchParams.get('startedBefore') ?? Infinity);
          const startAt = Number(searchParams.get('startAt') ?? 0);
          const matching = jira.worklogs.filter((worklog) => worklog.issue === issue && startedMs(worklog.started) >= after && startedMs(worklog.started) <= before);
          response = json(200, { startAt, maxResults: jira.pageSize, total: matching.length, worklogs: matching.slice(startAt, startAt + jira.pageSize) });
        } else if (method === 'POST') {
          const valid = Number.isInteger(body?.timeSpentSeconds) && body.timeSpentSeconds > 0 && STARTED.test(body?.started ?? '') && body?.comment?.type === 'doc' && body.comment.version === 1;
          if (!valid) response = json(400, { errorMessages: [], errors: { worklog: 'Worklog is not valid.' } });
          else {
            jira.worklogs.push({ issue, author: { accountId }, started: body.started, timeSpentSeconds: body.timeSpentSeconds, comment: body.comment });
            response = json(201, { id: String(jira.worklogs.length), issueId: issue });
          }
        } else response = json(405, { errorMessages: ['Method not allowed.'] });
      }
      if (fault?.mode === 'timeout-after-save') throw timeout();
      if (fault?.mode === '503-after-save') return json(503, { errorMessages: ['Service unavailable.'] });
      return response;
    },
  };
  return jira;
}
