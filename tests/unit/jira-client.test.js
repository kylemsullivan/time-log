// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createJiraClient, JiraError } from '../../cli/jira-client.mjs';
import { planNotes } from '../../src/lib/worklogs.js';
import { FAKE_BASE_URL, FAKE_EMAIL, FAKE_TOKEN, fakeJira } from '../helpers/fake-jira.js';

const [worklog] = planNotes([{ date: '2026-12-15', content: '# Tasks\n- IMAN-9500 (00:00–01:00, 08:30–09:00): Analyze `code`' }]).worklogs;

function setup(options = {}, overrides = {}) {
  const jira = fakeJira(options);
  const sleeps = [];
  const client = createJiraClient({ baseUrl: FAKE_BASE_URL, email: FAKE_EMAIL, token: FAKE_TOKEN, fetch: jira.fetch, sleep: async (ms) => { sleeps.push(ms); }, ...overrides });
  return { jira, client, sleeps };
}
const rejection = async (promise) => { try { await promise; } catch (error) { return error; } throw new Error('expected a rejection'); };

describe('configuration', () => {
  it('refuses a base URL that is not https, and missing credentials', () => {
    expect(() => createJiraClient({ baseUrl: 'http://example.atlassian.net', email: 'a', token: 'b' })).toThrow('must start with https://');
    expect(() => createJiraClient({ baseUrl: 'nope', email: 'a', token: 'b' })).toThrow('is not a URL');
    expect(() => createJiraClient({ baseUrl: FAKE_BASE_URL, email: 'a', token: '' })).toThrow('both required');
  });
});

describe('requests', () => {
  it('keeps a path in the base URL and drops a trailing slash', async () => {
    const { jira, client } = setup({}, { baseUrl: `${FAKE_BASE_URL}/ex/jira/cloud-id/` });
    await client.myself().catch(() => {});
    expect(jira.requests[0].path).toBe('/ex/jira/cloud-id/rest/api/3/myself');
  });

  it('reads the current user with basic auth', async () => {
    const { jira, client } = setup();
    expect(await client.myself()).toMatchObject({ accountId: 'me', timeZone: 'America/Chicago' });
    expect(jira.requests[0]).toMatchObject({ method: 'GET', path: '/rest/api/3/myself' });
    expect(jira.requests[0].headers.Authorization).toBe(`Basic ${Buffer.from(`${FAKE_EMAIL}:${FAKE_TOKEN}`).toString('base64')}`);
  });

  it('adds a worklog with seconds, a Jira timestamp and an ADF comment, and no estimate override', async () => {
    const { jira, client } = setup();
    await client.addWorklog(worklog);
    const [post] = jira.posts();
    expect(post.path).toBe('/rest/api/3/issue/IMAN-9500/worklog');
    expect(post.query).toEqual({});
    expect(post.body).toEqual({
      timeSpentSeconds: 5400,
      started: '2026-12-15T08:30:00.000-0500',
      comment: { version: 1, type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Analyze ' }, { type: 'text', text: 'code', marks: [{ type: 'code' }] }] }] },
    });
    expect(jira.worklogs).toHaveLength(1);
  });

  it('follows pagination to the last page', async () => {
    const { jira, client } = setup({ pageSize: 2 });
    for (let index = 0; index < 5; index += 1) jira.seed('IMAN-9500', `2026-12-15T0${index}:15:00.000-0500`, 900);
    jira.seed('IMAN-9500', '2026-12-14T09:00:00.000-0500', 900); // outside the window
    const all = await client.listWorklogs(worklog);
    expect(all).toHaveLength(5);
    expect(jira.requests.map((request) => request.query.startAt)).toEqual(['0', '2', '4']);
  });

  it('returns an empty list for a ticket with no worklogs', async () => {
    const { client } = setup();
    expect(await client.listWorklogs(worklog)).toEqual([]);
  });
});

describe('failures', () => {
  it('waits for Retry-After on a 429 and then sends the request again', async () => {
    const { jira, client, sleeps } = setup();
    jira.failNext('POST', 429, { retryAfter: '7' });
    await client.addWorklog(worklog);
    expect(sleeps).toEqual([7000]);
    expect(jira.posts()).toHaveLength(2);
    expect(jira.worklogs).toHaveLength(1);
  });

  it('gives up on a 429 that keeps coming, as a definite failure', async () => {
    const { jira, client } = setup({}, { rateLimitRetries: 1 });
    jira.failNext('GET', 429);
    jira.failNext('GET', 429);
    const error = await rejection(client.myself());
    expect(error).toBeInstanceOf(JiraError);
    expect(error).toMatchObject({ status: 429, uncertain: false });
  });

  it('marks timeouts, dropped connections and 5xx as uncertain, and does not resend a POST itself', async () => {
    for (const mode of ['timeout', 'dropped', 503]) {
      const { jira, client } = setup();
      jira.failNext('POST', mode);
      const error = await rejection(client.addWorklog(worklog));
      expect(error.uncertain).toBe(true);
      expect(jira.posts()).toHaveLength(1);
    }
  });

  it('retries a read that timed out', async () => {
    const { jira, client, sleeps } = setup();
    jira.failNext('GET', 'timeout');
    jira.failNext('GET', 503);
    expect(await client.myself()).toMatchObject({ accountId: 'me' });
    expect(sleeps).toEqual([1000, 2000]);
  });

  it('reports a 4xx as a definite failure with Jira\'s message and a hint', async () => {
    const { client } = setup();
    const error = await rejection(client.listWorklogs({ ...worklog, ticket: 'NOPE-1' }));
    expect(error).toMatchObject({ status: 404, uncertain: false });
    expect(error.message).toBe('GET /rest/api/3/issue/NOPE-1/worklog: HTTP 404. Issue does not exist or you do not have permission to see it. The issue does not exist or you cannot see it.');
  });

  it('never puts the token in an error message', async () => {
    const jira = fakeJira();
    const client = createJiraClient({ baseUrl: FAKE_BASE_URL, email: FAKE_EMAIL, token: 'wrong-secret-token', fetch: jira.fetch });
    const error = await rejection(client.myself());
    expect(error.status).toBe(401);
    expect(error.message).toContain('Check JIRA_EMAIL and JIRA_API_TOKEN');
    expect(error.message).not.toContain('wrong-secret-token');
    expect(error.message).not.toContain(Buffer.from(`${FAKE_EMAIL}:wrong-secret-token`).toString('base64'));
  });
});
