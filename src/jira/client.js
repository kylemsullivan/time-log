import { addWorklogRequest, listWorklogsRequest, myselfRequest, requestUrl } from '../lib/worklogs.js';

// A small Jira Cloud REST v3 client: who am I, read a ticket's worklogs, add a worklog. It sends the requests
// built in src/lib/worklogs.js and adds only the credential, which never appears in a message or a log.
// The command (cli/) and the app's main process (electron/) both use it; it takes its `fetch` as an argument.

// `uncertain` means the request may have reached Jira and taken effect: a timeout, a dropped connection or a
// 5xx. The caller must look before sending it again.
export class JiraError extends Error {
  constructor(message, { status = 0, uncertain = false } = {}) {
    super(message);
    this.name = 'JiraError';
    this.status = status;
    this.uncertain = uncertain;
  }
}

const HINTS = {
  401: 'Check the Jira email and API token. A token also stops working when it expires.',
  403: 'Your account is not allowed to do this.',
  404: 'The issue does not exist or you cannot see it.',
};
const MAX_RETRY_AFTER_SECONDS = 300;
const defaultSleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

function errorDetail(text) {
  try {
    const body = JSON.parse(text);
    const messages = [...(body.errorMessages ?? []), ...Object.values(body.errors ?? {})].filter(Boolean);
    if (messages.length) return messages.join(' ');
    if (typeof body.message === 'string') return body.message;
  } catch { /* not JSON */ }
  return '';
}

// Seconds to wait from a Retry-After header, which is a number of seconds or an HTTP date.
function retryAfterSeconds(response, now) {
  const value = response.headers.get('Retry-After');
  if (!value) return 5;
  if (/^\d+(\.\d+)?$/.test(value.trim())) return Number(value);
  const date = Date.parse(value);
  return Number.isNaN(date) ? 5 : Math.max(0, Math.ceil((date - now()) / 1000));
}

export function createJiraClient({ baseUrl, email, token, noteZone, fetch: send = globalThis.fetch, sleep = defaultSleep, now = Date.now, timeoutMs = 30_000, rateLimitRetries = 5, readAttempts = 3 }) {
  let origin;
  try { origin = new URL(baseUrl); } catch { throw new Error('The Jira site address is not a URL. It should look like https://your-site.atlassian.net'); }
  if (origin.protocol !== 'https:') throw new Error('The Jira site address must start with https://');
  if (!email || !token) throw new Error('The Jira email and API token are both required.');
  const authorization = `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`;

  // Sends one request. A 429 was refused, not processed, so it is safe to wait as told and send it again.
  async function call(request) {
    const label = `${request.method} ${request.path}`;
    for (let waits = 0; ; waits += 1) {
      let response;
      try {
        response = await send(requestUrl(request, `${origin.origin}${origin.pathname}`), {
          method: request.method,
          headers: { ...request.headers, Authorization: authorization },
          body: request.body ? JSON.stringify(request.body) : undefined,
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
        const reason = timedOut ? `no response after ${timeoutMs / 1000}s` : `connection failed (${error?.cause?.code ?? error?.code ?? error?.name ?? 'unknown'})`;
        throw new JiraError(`${label}: ${reason}`, { uncertain: true });
      }
      const text = await response.text().catch(() => '');
      if (response.status === 429) {
        const seconds = retryAfterSeconds(response, now);
        if (waits >= rateLimitRetries || seconds > MAX_RETRY_AFTER_SECONDS) throw new JiraError(`${label}: rate limited by Jira (HTTP 429). Try again in ${seconds}s.`, { status: 429 });
        await sleep(seconds * 1000);
        continue;
      }
      if (response.ok) {
        try { return text ? JSON.parse(text) : null; } catch { return null; }
      }
      const detail = [errorDetail(text), HINTS[response.status]].filter(Boolean).join(' ');
      throw new JiraError(`${label}: HTTP ${response.status}${detail ? `. ${detail}` : ''}`, { status: response.status, uncertain: response.status >= 500 });
    }
  }

  // Reads change nothing, so one that may or may not have arrived is simply sent again.
  async function read(request) {
    for (let attempt = 1; ; attempt += 1) {
      try { return await call(request); } catch (error) {
        if (!error.uncertain || attempt >= readAttempts) throw error;
        await sleep(1000 * 2 ** (attempt - 1));
      }
    }
  }

  return {
    myself: () => read(myselfRequest()),
    // Every worklog on the ticket around the worklog's date, following pagination to the end.
    async listWorklogs(worklog) {
      const all = [];
      for (;;) {
        const page = await read(listWorklogsRequest(worklog, { noteZone, startAt: all.length }));
        const items = page?.worklogs ?? [];
        all.push(...items);
        const done = typeof page?.total === 'number' ? all.length >= page.total : items.length < (page?.maxResults ?? Infinity);
        if (!items.length || done) return all;
      }
    },
    // Not retried here: a failure that may have succeeded has to be checked first (see submitWorklog in engine.js).
    addWorklog: (worklog) => call(addWorklogRequest(worklog)),
  };
}
