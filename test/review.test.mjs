import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createApp } from '../app.mjs';
import { createRepositoryVerifier } from '../github.mjs';

test('Express submissions and reviews persist in one SQLite table', { timeout: 30_000 }, async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'relay-test-'));
  const database = join(directory, 'submissions.sqlite');
  let server;
  t.after(async () => {
    if (server) await stop(server);
    rmSync(database, { force: true });
    rmdirSync(directory);
  });
  const githubRequests = [];
  const verifier = createRepositoryVerifier({ request: async (url) => {
    githubRequests.push(url.href);
    if (url.pathname === '/repos/owner/missing') return new Response(null, { status: 404 });
    if (url.pathname === '/repos/owner/rate-limited') {
      return new Response(null, { status: 403, headers: { 'x-ratelimit-remaining': '0' } });
    }
    if (url.pathname === '/repos/owner/timed-out') throw new DOMException('Request timed out', 'TimeoutError');
    assert.equal(url.pathname, '/repos/ExpressJS/Express');
    return Response.json({ full_name: 'expressjs/express' });
  } });
  server = await launch(database, verifier);
  const collection = '/api/submissions';
  const valid = {
    title: 'Search service',
    repoUrl: 'https://github.com/ExpressJS/Express.git/?tab=readme-ov-file#readme',
    summary: 'Adds prefix search to the results endpoint.',
  };

  const { data: demo } = await request(server, collection);
  await t.test('rejects invalid inputs before contacting GitHub', async () => {
    assert.equal(demo.length, 5);
    const result = await request(server, collection, 'POST', {
      title: ' ', summary: 'x'.repeat(281), repoUrl: 'https://example.com/team/search-service',
    });
    assert.equal(result.status, 422);
    assert.deepEqual(Object.keys(result.data.fields).sort(), ['repoUrl', 'summary', 'title']);
    assert.deepEqual(githubRequests, []);
    assert.deepEqual((await request(server, collection)).data, demo);
  });

  await t.test('rejects a well-formed GitHub URL when the repository does not exist', async () => {
    const result = await request(server, collection, 'POST', { ...valid, repoUrl: 'https://github.com/owner/missing' });
    assert.equal(result.status, 422);
    assert.match(result.data.fields.repoUrl, /could not find/);
    assert.deepEqual(githubRequests, ['https://api.github.com/repos/owner/missing']);
    assert.deepEqual((await request(server, collection)).data, demo);
  });

  await t.test('returns a retryable error when GitHub rate-limits or times out without saving', async () => {
    for (const name of ['rate-limited', 'timed-out']) {
      const result = await request(server, collection, 'POST', { ...valid, repoUrl: `https://github.com/owner/${name}` });
      assert.equal(result.status, 503);
      assert.match(result.data.error, /try again/i);
      assert.equal(result.data.fields, undefined);
    }
    assert.deepEqual((await request(server, collection)).data, demo);
  });

  const created = await request(server, collection, 'POST', { ...valid, status: 'Approved' });
  assert.equal(created.status, 201);
  assert.equal(created.data.status, 'Pending');
  assert.equal(created.data.repo_url, 'https://github.com/expressjs/express');
  const reviewPath = (id) => `${collection}/${id}/review`;
  const changesPath = reviewPath(created.data.id);
  const feedback = 'Add a regression check for mixed-case search.';
  let changes;
  await t.test('requires feedback for Changes Requested and saves it when supplied', async () => {
    const missing = await request(server, changesPath, 'PATCH', { status: 'Changes Requested', feedback: '   ' });
    assert.equal(missing.status, 422);
    assert.ok(missing.data.fields.feedback);
    assert.equal((await request(server, collection)).data[0].status, 'Pending');
    const invalid = await request(server, changesPath, 'PATCH', { status: 'Pending', feedback: 'x'.repeat(1001) });
    assert.equal(invalid.status, 422);
    assert.deepEqual(Object.keys(invalid.data.fields).sort(), ['feedback', 'status']);

    const updated = await request(server, changesPath, 'PATCH', { status: 'Changes Requested', feedback });
    assert.equal(updated.status, 200);
    assert.equal(updated.data.status, 'Changes Requested');
    assert.equal(updated.data.feedback, feedback);
    changes = updated.data;
  });

  let approved;
  await t.test('saves an approval without requiring a comment', async () => {
    const second = await request(server, collection, 'POST', { ...valid, title: 'Search documentation' });
    assert.equal(second.status, 201);
    const saved = await request(server, reviewPath(second.data.id), 'PATCH', { status: 'Approved' });
    assert.equal(saved.status, 200);
    assert.equal(saved.data.status, 'Approved');
    assert.equal(saved.data.feedback, '');
    approved = saved.data;
    assert.equal((await request(server, reviewPath(9999), 'PATCH', { status: 'Approved' })).status, 404);
  });

  await t.test('upgrades older databases without changing existing submissions', async () => {
    const before = await request(server, collection);
    server.db.exec('ALTER TABLE submissions DROP COLUMN withdrawn_at');
    await stop(server);
    server = null;
    server = await launch(database, verifier);
    assert.deepEqual(await request(server, collection), before);
  });

  let withdrawn;
  const pending = demo.find((row) => row.status === 'Pending');
  await t.test('withdraws only pending submissions and keeps them out of the review queue', async () => {
    for (const priorReview of [approved, changes]) {
      const response = await request(server, reviewPath(priorReview.id), 'PATCH', { action: 'withdraw' });
      assert.equal(response.status, 409);
    }
    const malformed = await request(server, reviewPath(pending.id), 'PATCH', { action: 'withdraw', status: 'Approved' });
    assert.equal(malformed.status, 422);
    const result = await request(server, reviewPath(pending.id), 'PATCH', { action: 'withdraw' });
    assert.equal(result.status, 200);
    assert.equal(result.data.status, 'Pending');
    assert.ok(result.data.withdrawn_at);
    withdrawn = result.data;
    assert.deepEqual((await request(server, reviewPath(pending.id), 'PATCH', { action: 'withdraw' })).data, withdrawn);
    assert.ok(!(await request(server, collection)).data.some((row) => row.id === pending.id));
    assert.deepEqual((await request(server, `${collection}?includeWithdrawn=true`)).data.find((row) => row.id === pending.id), withdrawn);
    assert.equal((await request(server, reviewPath(pending.id), 'PATCH', { status: 'Approved' })).status, 409);
  });

  await t.test('reopens SQLite, keeps both outcomes and upgrades only the old demo link', async () => {
    server.db.prepare('UPDATE submissions SET repo_url = ?, feedback = ? WHERE id = 2')
      .run('https://github.com/relay-demo/account-settings', 'An earlier demo review edit.');
    await stop(server);
    server = null;
    server = await launch(database, verifier);
    const result = await request(server, `${collection}?includeWithdrawn=true`);
    assert.equal(result.status, 200);
    assert.equal(result.data.length, 7);
    assert.deepEqual(result.data.slice(0, 2), [approved, changes]);
    assert.deepEqual(result.data.find(({ id }) => id === 2), { ...demo[1], feedback: 'An earlier demo review edit.' });
    assert.deepEqual(result.data.find(({ id }) => id === withdrawn.id), withdrawn);
    const db = new DatabaseSync(database, { readOnly: true });
    try {
      const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all();
      assert.deepEqual(tables.map(({ name }) => name), ['submissions']);
    } finally {
      db.close();
    }
  });

  await t.test('restores the same submission to the queue as pending', async () => {
    const restored = await request(server, reviewPath(withdrawn.id), 'PATCH', { action: 'restore' });
    assert.equal(restored.status, 200);
    assert.deepEqual(restored.data, pending);
    assert.deepEqual((await request(server, reviewPath(withdrawn.id), 'PATCH', { action: 'restore' })).data, pending);
    assert.deepEqual((await request(server, collection)).data.find(({ id }) => id === pending.id), pending);
  });

  await t.test('accepts only one of a concurrent withdrawal and approval', async () => {
    const [withdrawal, approval] = await Promise.all([
      request(server, reviewPath(pending.id), 'PATCH', { action: 'withdraw' }),
      request(server, reviewPath(pending.id), 'PATCH', { status: 'Approved' }),
    ]);
    assert.deepEqual([withdrawal.status, approval.status].sort(), [200, 409]);
    const winner = withdrawal.status === 200 ? withdrawal : approval;
    const record = (await request(server, `${collection}?includeWithdrawn=true`)).data.find(({ id }) => id === pending.id);
    assert.deepEqual(record, winner.data);
  });
});

async function launch(database, verifyRepository) {
  const db = new DatabaseSync(database);
  try {
    const server = createApp(db, verifyRepository).listen(0, '127.0.0.1');
    await once(server, 'listening');
    return { server, db, url: `http://127.0.0.1:${server.address().port}` };
  } catch (error) {
    db.close();
    throw error;
  }
}

async function stop({ server, db }) {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  db.close();
}

async function request(server, path, method = 'GET', data) {
  const response = await fetch(server.url + path, {
    method,
    headers: data ? { 'Content-Type': 'application/json' } : undefined,
    body: data ? JSON.stringify(data) : undefined,
    signal: AbortSignal.timeout(5000),
  });
  return { status: response.status, data: await response.json() };
}
