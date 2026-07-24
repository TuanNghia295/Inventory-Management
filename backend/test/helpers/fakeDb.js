// In-memory stand-in for src/db/pool.js so repo.js can be unit-tested without
// a live PostgreSQL. Handlers are matched against the SQL text in order.

import { mock } from 'node:test';

export function createFakeDb(handlers = []) {
  const calls = [];
  const rules = [...handlers];

  const query = async (text, params) => {
    calls.push({ text: squash(text), params });
    for (const rule of rules) {
      if (matches(rule.match, text)) {
        const rows = typeof rule.rows === 'function' ? rule.rows(params) : rule.rows ?? [];
        return { rows, rowCount: rule.rowCount ?? rows.length };
      }
    }
    return { rows: [], rowCount: 0 };
  };

  return {
    query,
    calls,
    // SQL statements issued so far, whitespace-normalized.
    sql: () => calls.map((c) => c.text),
    find: (match) => calls.filter((c) => matches(match, c.text)),
  };
}

let current = createFakeDb();
let repoModule = null;

// Points src/db/pool.js at a fresh fake and returns { db, repo }. repo.js is
// imported once (single module instance) so its coverage is reported as one file.
export async function loadRepoWithFakeDb(handlers = []) {
  current = createFakeDb(handlers);
  if (!repoModule) {
    mock.module(new URL('../../src/db/pool.js', import.meta.url).href, {
      namedExports: { query: (text, params) => current.query(text, params), pool: {} },
    });
    repoModule = await import('../../src/repo.js');
  }
  return { db: current, repo: repoModule };
}

const squash = (text) => text.replace(/\s+/g, ' ').trim();
const matches = (match, text) =>
  match instanceof RegExp ? match.test(squash(text)) : squash(text).includes(match);
