import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach } from 'vitest';
import { cleanup } from '@testing-library/react';

// No test may reach the network. Code that talks to Jira takes its `fetch` as an argument, and tests pass
// the in-memory one from tests/helpers/fake-jira.js.
const realFetch = globalThis.fetch;
beforeEach(() => { globalThis.fetch = () => { throw new Error('Tests must not use the network. Pass a fake fetch instead.'); }; });

afterEach(() => { globalThis.fetch = realFetch; cleanup(); if (typeof window !== "undefined") delete window.timeLog; });
